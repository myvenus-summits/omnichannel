import { Injectable, Logger, NotFoundException, BadRequestException, Inject, Optional } from '@nestjs/common';
import type { CreateMessageDto } from '../dto';
import type { IMessage, IMessageRepository } from '../interfaces';
import {
  MESSAGE_REPOSITORY,
  OMNICHANNEL_MODULE_OPTIONS,
  type OmnichannelModuleOptions,
} from '../interfaces';
import { WhatsAppAdapter } from '../adapters/whatsapp.adapter';
import { InstagramAdapter } from '../adapters/instagram.adapter';
import { WhatsAppCloudAdapter } from '../adapters/whatsapp-cloud.adapter';
import type { AdapterCredentialsOverride, ChannelAdapter } from '../adapters/channel.adapter.interface';
import { ConversationService } from './conversation.service';
import type { MessageDirection, MessageStatus, SendMessageResult } from '../types';
import { isUniqueViolation } from './unique-violation';
import { maskMessageId, redactError } from '../utils/redact';
import {
  encodeCloudTemplateId,
  parseCloudTemplateId,
  type WhatsAppCloudTemplate,
} from '../providers/whatsapp-cloud/send';

const CHANNEL_MESSAGE_LIMITS: Record<string, number> = {
  whatsapp: 1024,
  instagram: 1000,
};
const DEFAULT_MESSAGE_LIMIT = 1000;

/**
 * 긴 텍스트를 최대 길이 이하의 청크로 분할 (줄바꿈 기준 우선 분할)
 */
function splitTextIntoChunks(text: string, maxLength: number): string[] {
  if (text.length <= maxLength) return [text];

  const chunks: string[] = [];
  let remaining = text;

  while (remaining.length > 0) {
    if (remaining.length <= maxLength) {
      chunks.push(remaining);
      break;
    }

    // 줄바꿈 기준으로 분할 시도
    let splitIndex = remaining.lastIndexOf('\n', maxLength);
    if (splitIndex <= 0) {
      // 줄바꿈이 없으면 공백 기준으로 분할
      splitIndex = remaining.lastIndexOf(' ', maxLength);
    }
    if (splitIndex <= 0) {
      // 공백도 없으면 강제 분할
      splitIndex = maxLength;
    }

    chunks.push(remaining.substring(0, splitIndex));
    remaining = remaining.substring(splitIndex).replace(/^\n/, '');
  }

  return chunks;
}

@Injectable()
export class MessageService {
  private readonly logger = new Logger(MessageService.name);

  constructor(
    @Inject(MESSAGE_REPOSITORY)
    private readonly messageRepository: IMessageRepository,
    @Optional()
    @Inject(OMNICHANNEL_MODULE_OPTIONS)
    private readonly moduleOptions: OmnichannelModuleOptions | undefined,
    private readonly whatsappAdapter: WhatsAppAdapter,
    private readonly instagramAdapter: InstagramAdapter,
    private readonly conversationService: ConversationService,
    @Optional()
    private readonly whatsappCloudAdapter?: WhatsAppCloudAdapter,
  ) {}

  /**
   * 대화 채널 + 채널 설정의 `whatsappProvider` 로 어댑터를 고른다(AXRND-188 C1).
   *
   * `meta_cloud` 인데 Cloud 어댑터가 없으면(모듈 배선 누락) Twilio 로 조용히 떨어지지 않고 던진다 —
   * 전환한 번호로 Twilio 가 보내면 sender 를 지운 뒤에는 전부 실패하고, 그 전에는 Twilio 요금이 나간다.
   */
  private adapterFor(
    channel: string,
    credentials: AdapterCredentialsOverride | undefined,
  ):
    | { provider: 'meta_cloud'; adapter: WhatsAppCloudAdapter }
    | { provider: 'twilio' | null; adapter: ChannelAdapter } {
    if (channel === 'instagram') return { adapter: this.instagramAdapter, provider: null };
    if (credentials?.whatsappProvider === 'meta_cloud') {
      if (!this.whatsappCloudAdapter) {
        throw new BadRequestException(
          'whatsappProvider=meta_cloud 인데 WhatsAppCloudAdapter 가 등록되지 않았다',
        );
      }
      return { adapter: this.whatsappCloudAdapter, provider: 'meta_cloud' };
    }
    return { adapter: this.whatsappAdapter, provider: 'twilio' };
  }

  /**
   * 호스트가 넘긴 템플릿 값(지금은 Twilio ContentSid)을 Cloud API 템플릿으로 바꾼다.
   * `cloud:<언어>:<이름>` 으로 넘겼으면 그대로 쓴다.
   */
  private async resolveCloudTemplate(
    templateId: string,
    variables: Readonly<Record<string, string>>,
    context: { channelConfigId: number | null; clinicId: number | null },
  ): Promise<WhatsAppCloudTemplate> {
    const direct = parseCloudTemplateId(templateId);
    if (direct) return direct;

    const resolver = this.moduleOptions?.whatsappCloudTemplateResolver;
    const resolved = resolver ? await resolver(templateId, variables, context) : null;
    if (!resolved) {
      throw new BadRequestException(
        `Cloud API 템플릿 대응이 없다(templateId=${templateId}) — whatsappCloudTemplateResolver 를 확인한다`,
      );
    }
    return resolved;
  }

  /**
   * channelConfigId로 동적 credentials 조회
   */
  private async resolveCredentials(
    channelConfigId?: number | null,
  ): Promise<AdapterCredentialsOverride | undefined> {
    if (!channelConfigId || !this.moduleOptions?.channelCredentialsResolver) {
      return undefined;
    }
    try {
      const creds =
        await this.moduleOptions.channelCredentialsResolver(channelConfigId);
      return creds;
    } catch (error) {
      this.logger.warn(
        `Failed to resolve credentials for channelConfigId=${channelConfigId}`,
        redactError(error),
      );
      return undefined;
    }
  }

  private async resolveAutoAssigneeOnFirstReply(
    conversation: import('../interfaces').IConversation,
    senderUserId?: number,
    senderName?: string,
    senderRole?: string,
  ): Promise<number | null> {
    if (!this.moduleOptions?.resolveAutoAssigneeOnFirstReply) {
      return null;
    }

    return this.moduleOptions.resolveAutoAssigneeOnFirstReply({
      conversation,
      senderUserId,
      senderName,
      senderRole,
    });
  }

  async findByConversation(
    conversationId: number,
    options?: { limit?: number; before?: string },
  ): Promise<IMessage[]> {
    return this.messageRepository.findByConversation(conversationId, options);
  }

  async findOne(id: number): Promise<IMessage> {
    const message = await this.messageRepository.findOne(id);

    if (!message) {
      throw new NotFoundException(`Message #${id} not found`);
    }

    return message;
  }

  async create(data: Partial<IMessage>): Promise<IMessage> {
    return this.messageRepository.create(data);
  }

  async sendMessage(
    conversationId: number,
    dto: CreateMessageDto,
    senderUserId?: number,
    senderName?: string,
    senderRole?: string,
  ): Promise<IMessage> {
    const conversation = await this.conversationService.findOne(conversationId);

    // 멀티테넌트: conversation의 channelConfigId로 credentials 조회
    const credentials = await this.resolveCredentials(
      conversation.channelConfigId,
    );

    // Resolve reply-to context
    let replyToMessageId: number | null = null;
    let replyToPreview: string | null = null;
    let replyToExternalId: string | undefined;

    if (dto.replyToMessageId) {
      const replyTarget = await this.messageRepository.findOne(dto.replyToMessageId);
      if (replyTarget) {
        replyToMessageId = replyTarget.id;
        replyToPreview = (replyTarget.contentText ?? '').substring(0, 100) || null;
        replyToExternalId = replyTarget.channelMessageId;
      }
    }

    let result!: SendMessageResult;
    const selected = this.adapterFor(conversation.channel, credentials);
    const { adapter } = selected;
    let cloudTemplate: WhatsAppCloudTemplate | null = null;

    if (dto.contentType === 'template' && dto.templateId) {
      if (selected.provider === 'meta_cloud') {
        const cloudAdapter = selected.adapter;
        cloudTemplate = await this.resolveCloudTemplate(
          dto.templateId,
          dto.templateVariables ?? {},
          { channelConfigId: conversation.channelConfigId ?? null, clinicId: conversation.clinicId ?? null },
        );
        result = await cloudAdapter.sendTemplate(
          conversation.contactIdentifier,
          cloudTemplate,
          dto.templateVariables ?? {},
          credentials,
        );
      } else {
        result = await adapter.sendTemplateMessage(
          conversation.contactIdentifier,
          dto.templateId,
          dto.templateVariables ?? {},
          credentials,
        );
      }
    } else {
      const messageType =
        dto.contentType === 'text'
          ? 'text'
          : dto.contentType === 'image'
            ? 'image'
            : 'file';

      // 채널별 글자수 제한
      const maxLength = CHANNEL_MESSAGE_LIMITS[conversation.channel] ?? DEFAULT_MESSAGE_LIMIT;

      // 긴 텍스트 메시지를 청크로 분할하여 전송
      if (messageType === 'text' && dto.contentText && dto.contentText.length > maxLength) {
        const chunks = splitTextIntoChunks(dto.contentText, maxLength);
        this.logger.log(
          `Splitting long message (${dto.contentText.length} chars) into ${chunks.length} chunks`,
        );

        for (let i = 0; i < chunks.length; i++) {
          result = await adapter.sendMessage(
            conversation.contactIdentifier,
            {
              type: messageType,
              text: chunks[i],
              mediaUrl: undefined,
              // reply context는 첫 번째 청크에만 적용
              replyToExternalId: i === 0 ? replyToExternalId : undefined,
            },
            credentials,
          );

          if (!result.success) {
            throw new BadRequestException(
              `Failed to send message chunk ${i + 1}/${chunks.length}: ${result.error}`,
            );
          }
        }
      } else {
        result = await adapter.sendMessage(
          conversation.contactIdentifier,
          {
            type: messageType,
            text: dto.contentText,
            mediaUrl: dto.contentMediaUrl,
            replyToExternalId,
          },
          credentials,
        );
      }
    }

    if (!result.success) {
      throw new BadRequestException(`Failed to send message: ${result.error}`);
    }

    // `||` (not `??`) so an empty-string channelMessageId from the adapter
    // also falls back — `??` only catches null/undefined and would let '' pass.
    const channelMessageId = result.channelMessageId || `local-${Date.now()}`;
    // 메시지는 이미 나갔다. 저장 직전에 같은 channelMessageId 가 먼저 저장될 수 있다
    // (Instagram echo 웹훅이 답장 저장보다 먼저 들어올 때 — DEV-236). 그때 발송 실패로
    // 돌려주면 직원이 같은 메시지를 다시 보내므로, 이미 저장된 메시지를 결과로 쓴다.
    let message: IMessage;
    try {
      message = await this.create({
        conversationId,
        channelMessageId,
        direction: 'outbound',
        senderUserId,
        contentType: dto.contentType,
        contentText: dto.contentText ?? null,
        contentMediaUrl: dto.contentMediaUrl ?? null,
        replyToMessageId,
        replyToPreview,
        status: 'sent',
        senderName: senderName ?? null,
        // 어느 템플릿을 보냈는지는 이 시점에만 알 수 있다. 저장하지 않으면 남는 것은
        // `contentType='template'` 과 렌더된 본문뿐이고, 본문은 변수가 치환돼 있어
        // 어느 마스터에서 왔는지 되짚을 수 없다(문구가 개정되면 더더욱).
        // 호출부는 수동(CRM 템플릿 모달)·자동(예약 알림 등) 모두 이미 templateId 를 넘긴다.
        metadata:
          dto.contentType === 'template' && dto.templateId
            ? {
                templateSid: dto.templateId,
                // Cloud API 로 보냈으면 실제로 나간 템플릿(이름 + 언어)도 남긴다.
                ...(cloudTemplate ? { cloudTemplate: encodeCloudTemplateId(cloudTemplate) } : {}),
              }
            : null,
      });
    } catch (error) {
      const existing = isUniqueViolation(error)
        ? await this.messageRepository.findByChannelMessageId(channelMessageId)
        : null;
      if (!existing) throw error;
      this.logger.warn(
        `Message ${maskMessageId(channelMessageId)} was saved concurrently (unique violation), using the saved row`,
      );
      message = existing;
    }

    await this.conversationService.updateLastMessage(
      conversationId,
      dto.contentText?.substring(0, 100) ?? '[Media]',
      new Date(),
    );

    if (conversation.assignedUserId == null) {
      try {
        const assigneeId = await this.resolveAutoAssigneeOnFirstReply(
          conversation,
          senderUserId,
          senderName,
          senderRole,
        );

        if (assigneeId != null) {
          await this.conversationService.assignIfUnassigned(
            conversationId,
            assigneeId,
          );
        }
      } catch (error) {
        this.logger.warn(
          `Post-send auto-assignment failed for conversationId=${conversationId}`,
          redactError(error),
        );
      }
    }

    return message;
  }

  async createFromWebhook(
    conversationId: number,
    data: {
      channelMessageId: string;
      direction: MessageDirection;
      senderName?: string;
      contentType: string;
      contentText?: string;
      contentMediaUrl?: string;
      timestamp: Date;
      metadata?: Record<string, unknown>;
    },
  ): Promise<IMessage> {
    const existing = await this.messageRepository.findByChannelMessageId(
      data.channelMessageId,
    );

    if (existing) {
      this.logger.log(`Message ${maskMessageId(data.channelMessageId)} already exists`);
      return existing;
    }

    const message = await this.create({
      conversationId,
      channelMessageId: data.channelMessageId,
      direction: data.direction,
      senderName: data.senderName ?? null,
      contentType: data.contentType as IMessage['contentType'],
      contentText: data.contentText ?? null,
      contentMediaUrl: data.contentMediaUrl ?? null,
      status: 'delivered',
      metadata: data.metadata ?? null,
      senderUserId: null,
      createdAt: data.timestamp,
    });

    if (data.direction === 'inbound') {
      await this.conversationService.incrementUnreadCount(conversationId);
    }

    await this.conversationService.updateLastMessage(
      conversationId,
      data.contentText?.substring(0, 100) ?? '[Media]',
      data.timestamp,
    );

    return message;
  }

  async updateStatus(
    channelMessageId: string,
    status: MessageStatus,
    errorMetadata?: { errorCode?: number; errorMessage?: string },
  ): Promise<void> {
    await this.messageRepository.updateStatus(channelMessageId, status, errorMetadata);
  }

  /**
   * 대화 메시지를 채널 API에서 가져와 누락된 메시지를 DB에 저장 (Instagram/WhatsApp)
   */
  async syncMessages(
    conversationId: number,
  ): Promise<{ synced: number; lastInboundAt: Date | null }> {
    const conversation = await this.conversationService.findOne(conversationId);
    const { channel } = conversation;

    if (channel !== 'instagram' && channel !== 'whatsapp') {
      throw new BadRequestException('Instagram 또는 WhatsApp 대화만 동기화할 수 있습니다');
    }

    const credentials = await this.resolveCredentials(conversation.channelConfigId);

    let channelMessages: import('../types').NormalizedMessage[];

    if (channel === 'instagram') {
      channelMessages = await this.instagramAdapter.fetchConversationMessages(
        conversation.contactIdentifier,
        credentials,
      );
    } else {
      // Cloud API 번호는 목록 조회 API 가 없어 빈 배열이 온다(웹훅이 유일한 원천).
      channelMessages = await this.adapterFor(channel, credentials).adapter.fetchMessages(
        conversation.contactIdentifier,
        { limit: 200 },
        credentials,
      );
    }

    let synced = 0;
    let newestSyncedTimestamp: Date | null = null;
    let newestSyncedPreview: string | null = null;
    // 동기화로 확인된 inbound 메시지의 최신 시각 (이미 저장된 메시지 포함) — 메시징 윈도우(lastInboundAt) 보정용
    let newestInboundTimestamp: Date | null = null;

    for (const msg of channelMessages) {
      // inbound 최신 시각은 이미 저장된 메시지여도 추적 — webhook 누락분을 sync 로 받았을 때
      // 메시징 윈도우(lastInboundAt)가 올바르게 리셋되도록 보정한다.
      if (
        msg.direction === 'inbound' &&
        (!newestInboundTimestamp || msg.timestamp > newestInboundTimestamp)
      ) {
        newestInboundTimestamp = msg.timestamp;
      }

      const existing = await this.messageRepository.findByChannelMessageId(
        msg.channelMessageId,
      );
      if (existing) continue;

      await this.create({
        conversationId,
        channelMessageId: msg.channelMessageId,
        direction: msg.direction,
        senderName: msg.senderName ?? null,
        contentType: msg.contentType as IMessage['contentType'],
        contentText: msg.contentText ?? null,
        contentMediaUrl: msg.contentMediaUrl ?? null,
        status: 'delivered',
        metadata: msg.metadata ?? null,
        senderUserId: null,
        createdAt: msg.timestamp,
      });
      synced++;

      if (!newestSyncedTimestamp || msg.timestamp > newestSyncedTimestamp) {
        newestSyncedTimestamp = msg.timestamp;
        newestSyncedPreview = msg.contentText?.substring(0, 100) ?? '[Media]';
      }
    }

    // Update conversation summary if synced messages are newer
    if (newestSyncedTimestamp) {
      const currentLastMessageAt = conversation.lastMessageAt
        ? new Date(conversation.lastMessageAt)
        : null;

      if (!currentLastMessageAt || newestSyncedTimestamp > currentLastMessageAt) {
        await this.conversationService.updateLastMessage(
          conversationId,
          newestSyncedPreview ?? '[Media]',
          newestSyncedTimestamp,
        );
      }
    }

    // 메시징 윈도우 보정: 동기화로 확인된 inbound 가 기존 lastInboundAt 보다 최신이면 갱신.
    // webhook 누락으로 lastInboundAt 이 멈춘 대화도 수동 sync 시 24h 윈도우가 올바르게 리셋된다.
    if (newestInboundTimestamp) {
      // entry 시점 스냅샷이 아니라 직전에 재조회한 값과 비교한다 — sync round-trip(채널 API
      // fetch + 메시지 저장 루프) 동안 webhook 이 더 최신 inbound 로 lastInboundAt 을 올렸을
      // 수 있어, 그 값을 과거로 덮어쓰지 않도록 한다 (stale-read lost update 방지).
      const fresh = await this.conversationService.findOne(conversationId);
      const currentLastInboundAt = fresh.lastInboundAt
        ? new Date(fresh.lastInboundAt)
        : null;
      if (!currentLastInboundAt || newestInboundTimestamp > currentLastInboundAt) {
        await this.conversationService.update(conversationId, {
          lastInboundAt: newestInboundTimestamp,
        });
        conversation.lastInboundAt = newestInboundTimestamp;
      } else {
        // DB 에 이미 더 최신 값이 있으면 그 값을 응답에 반영 (덮어쓰지 않음)
        conversation.lastInboundAt = fresh.lastInboundAt;
      }
    }

    this.logger.log(`Synced ${synced} ${channel} messages for conversation ${conversationId}`);
    return { synced, lastInboundAt: conversation.lastInboundAt ?? null };
  }

  /**
   * @deprecated syncMessages()를 사용하세요
   */
  async syncInstagramMessages(conversationId: number): Promise<{ synced: number }> {
    return this.syncMessages(conversationId);
  }

  async resendMessage(messageId: number): Promise<IMessage> {
    const original = await this.findOne(messageId);

    if (original.status !== 'failed') {
      throw new BadRequestException('Only failed messages can be resent');
    }
    if (original.direction !== 'outbound') {
      throw new BadRequestException('Only outbound messages can be resent');
    }

    if (original.contentType === 'template') {
      throw new BadRequestException(
        'Template messages cannot be resent. Please send a new template message.',
      );
    }

    if (!original.contentText && !original.contentMediaUrl) {
      throw new BadRequestException(
        'Cannot resend message: no content text or media URL found',
      );
    }

    const conversation = await this.conversationService.findOne(original.conversationId);
    const credentials = await this.resolveCredentials(conversation.channelConfigId);

    const { adapter } = this.adapterFor(conversation.channel, credentials);

    const messageType =
      original.contentType === 'text'
        ? 'text'
        : original.contentType === 'image'
          ? 'image'
          : 'file';

    const result = await adapter.sendMessage(
      conversation.contactIdentifier,
      {
        type: messageType as 'text' | 'image' | 'file',
        text: original.contentText ?? undefined,
        mediaUrl: original.contentMediaUrl ?? undefined,
      },
      credentials,
    );

    if (!result.success) {
      throw new BadRequestException(`Failed to resend message: ${result.error}`);
    }

    // 재발송은 새 메시지 id 를 받는다. 그 id 로 행을 옮기지 않으면 이후 상태 콜백(전달 · 실패)이 어느 행에도
    // 닿지 않아, 재발송한 메시지가 '보냄'에 멈추고 다시 실패해도 화면에 안 보인다.
    let trackedId = original.channelMessageId;
    const newId = result.channelMessageId;
    if (newId && newId !== original.channelMessageId) {
      if (this.messageRepository.updateChannelMessageId) {
        // 메시지는 이미 나갔다. 여기서 던지면 직원이 같은 메시지를 다시 보낸다 — 경고만 남긴다.
        try {
          await this.messageRepository.updateChannelMessageId(original.id, newId);
          trackedId = newId;
        } catch (error) {
          this.logger.warn(
            `Message ${messageId} resent as ${maskMessageId(newId)}, but updating channelMessageId failed — ` +
              `status callbacks for ${maskMessageId(newId)} will not reach this message: ${redactError(error)}`,
          );
        }
      } else {
        this.logger.warn(
          `Message ${messageId} resent as ${maskMessageId(newId)}, but messageRepository.updateChannelMessageId is not implemented — ` +
            'later status callbacks for the resent message will not be recorded',
        );
      }
    }

    // Clear error metadata and mark as sent
    await this.messageRepository.updateStatus(trackedId, 'sent', {
      errorCode: undefined,
      errorMessage: undefined,
    });

    this.logger.log(`Message ${messageId} resent successfully (new id: ${maskMessageId(newId)})`);

    return this.findOne(messageId);
  }
}
