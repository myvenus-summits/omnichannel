import { Injectable, Logger, Inject, Optional } from '@nestjs/common';
import type { ChannelAdapter, AdapterCredentialsOverride } from './channel.adapter.interface';
import type {
  MessageContent,
  SendMessageResult,
  NormalizedWebhookEvent,
  NormalizedMessage,
  ChannelType,
  MessageDirection,
  MessageContentType,
  MessageStatus,
  CtwaReferral,
} from '../types';
import type {
  InstagramWebhookDto,
  InstagramMessagingEvent,
  InstagramMessage,
} from '../dto/instagram-webhook.dto';
import {
  OMNICHANNEL_MODULE_OPTIONS,
  type OmnichannelModuleOptions,
} from '../interfaces';
import { maskIdentifier, redactDigits, redactError } from '../utils/redact';

/** 프로필 조회 한 번의 상한. 두 번(직접 · 대화 참여자) 까지 부르므로 웹훅 응답은 최대 약 10초 늦어진다. */
const PROFILE_LOOKUP_TIMEOUT_MS = 5_000;

interface InstagramApiResponse {
  recipient_id?: string;
  message_id?: string;
  error?: {
    message: string;
    type: string;
    code: number;
  };
}

interface InstagramConversationResponse {
  data: Array<{
    id: string;
    messages?: {
      data: Array<{
        id: string;
        message: string;
        from: { id: string; username?: string };
        to: { data: Array<{ id: string; username?: string }> };
        created_time: string;
      }>;
      paging?: {
        cursors: { before: string; after: string };
        next?: string;
      };
    };
  }>;
  paging?: {
    cursors: { before: string; after: string };
    next?: string;
  };
}

@Injectable()
export class InstagramAdapter implements ChannelAdapter {
  private readonly logger = new Logger(InstagramAdapter.name);
  private readonly accessToken: string;
  private readonly appSecret: string;
  private readonly webhookVerifyToken: string;
  private readonly pageId: string;
  private readonly instagramBusinessAccountId: string;
  private readonly apiVersion = 'v24.0';
  private readonly igBaseUrl = 'https://graph.instagram.com';

  readonly channel: ChannelType = 'instagram';

  constructor(
    @Optional()
    @Inject(OMNICHANNEL_MODULE_OPTIONS)
    private readonly options?: OmnichannelModuleOptions,
  ) {
    const meta = options?.meta;
    this.accessToken = meta?.accessToken ?? '';
    this.appSecret = meta?.appSecret ?? '';
    this.webhookVerifyToken = meta?.webhookVerifyToken ?? '';
    this.pageId = meta?.pageId ?? '';
    this.instagramBusinessAccountId = meta?.instagramBusinessAccountId ?? '';

    if (!this.accessToken) {
      this.logger.warn('Instagram access token not configured');
    }
    if (!this.pageId) {
      this.logger.warn('Instagram page ID not configured');
    }
    if (!this.instagramBusinessAccountId) {
      this.logger.warn('Instagram Business Account ID not configured - direction detection may be inaccurate');
    }
  }

  /**
   * Resolve credentials: override가 있으면 override 사용, 없으면 기본값 사용
   */
  private resolveCredentials(credentials?: AdapterCredentialsOverride) {
    const meta = credentials?.meta;
    return {
      accessToken: meta?.accessToken || this.accessToken,
      pageId: meta?.pageId || this.pageId,
      instagramBusinessAccountId:
        meta?.instagramBusinessAccountId || this.instagramBusinessAccountId,
    };
  }

  /**
   * Send a message via Instagram Messaging API (using Facebook Graph API)
   * https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login/messaging-api
   */
  async sendMessage(
    to: string,
    content: MessageContent,
    credentials?: AdapterCredentialsOverride,
    options?: { messagingType?: 'RESPONSE' | 'MESSAGE_TAG' },
  ): Promise<SendMessageResult> {
    try {
      const resolved = this.resolveCredentials(credentials);
      if (!resolved.accessToken) {
        throw new Error('Instagram access token not configured');
      }
      const endpointId = resolved.instagramBusinessAccountId || resolved.pageId;
      if (!endpointId) {
        throw new Error('Instagram page ID or account ID not configured');
      }

      const messagePayload = this.buildMessagePayload(content);
      // Instagram Messaging uses the Instagram Graph API endpoint
      const url = `${this.igBaseUrl}/${this.apiVersion}/${endpointId}/messages`;

      const requestBody: Record<string, unknown> = {
        recipient: { id: to },
        message: messagePayload,
        ...(options?.messagingType ? { messaging_type: options.messagingType } : {}),
      };

      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${resolved.accessToken}`,
        },
        body: JSON.stringify(requestBody),
      });

      const result = (await response.json()) as InstagramApiResponse;

      if (!response.ok || result.error) {
        this.logger.error('Instagram API error', redactError(result.error));
        return {
          success: false,
          error: result.error?.message ?? 'Unknown Instagram API error',
        };
      }

      this.logger.log(`Message sent to Instagram user ${maskIdentifier(to)} via ${endpointId}: ${result.message_id}`);

      return {
        success: true,
        channelMessageId: result.message_id,
      };
    } catch (error) {
      this.logger.error('Failed to send Instagram message', redactError(error));
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error',
      };
    }
  }

  /**
   * Send a template message (Instagram generic template)
   * Note: Instagram has limited template support compared to Messenger
   */
  async sendTemplateMessage(
    to: string,
    templateId: string,
    variables: Record<string, string>,
    credentials?: AdapterCredentialsOverride,
  ): Promise<SendMessageResult> {
    try {
      const resolved = this.resolveCredentials(credentials);
      if (!resolved.accessToken) {
        throw new Error('Instagram access token not configured');
      }
      const endpointId = resolved.instagramBusinessAccountId || resolved.pageId;
      if (!endpointId) {
        throw new Error('Instagram page ID or account ID not configured');
      }

      // Instagram uses generic templates for structured messages
      const url = `${this.igBaseUrl}/${this.apiVersion}/${endpointId}/messages`;

      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${resolved.accessToken}`,
        },
        body: JSON.stringify({
          recipient: { id: to },
          message: {
            attachment: {
              type: 'template',
              payload: {
                template_type: 'generic',
                elements: [
                  {
                    title: variables['title'] ?? templateId,
                    subtitle: variables['subtitle'] ?? '',
                    image_url: variables['image_url'],
                    buttons: variables['buttons']
                      ? JSON.parse(variables['buttons'])
                      : undefined,
                  },
                ],
              },
            },
          },
        }),
      });

      const result = (await response.json()) as InstagramApiResponse;

      if (!response.ok || result.error) {
        this.logger.error('Instagram template API error', redactError(result.error));
        return {
          success: false,
          error: result.error?.message ?? 'Unknown Instagram API error',
        };
      }

      this.logger.log(`Template message sent to ${maskIdentifier(to)}: ${result.message_id}`);

      return {
        success: true,
        channelMessageId: result.message_id,
      };
    } catch (error) {
      this.logger.error('Failed to send Instagram template message', redactError(error));
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error',
      };
    }
  }

  /**
   * Parse Instagram webhook payload into normalized event
   */
  /**
   * 첫 이벤트 하나만. 웹훅 처리는 한 요청의 이벤트를 전부 돌려주는 `parseWebhookEvents` 를 쓴다.
   */
  parseWebhookPayload(payload: unknown): NormalizedWebhookEvent | null {
    return this.parseWebhookEvents(payload).events[0]?.event ?? null;
  }

  /**
   * 한 요청의 이벤트를 전부 돌려준다(AXRND-188 3차 ③). Meta 는 여러 계정 · 여러 이벤트를 한 요청에 묶어
   * 보낼 수 있다(Graph 웹훅 문서: 최대 1,000건, 묶음은 보장되지 않음). 예전처럼 첫 이벤트만 읽으면 나머지가
   * 200 과 함께 사라진다.
   *
   * 이벤트마다 그 하나만 담은 본문(`source`)과 시각(`occurredAt`, Meta `timestamp` — 밀리초)을 함께 준다 —
   * 수신 격리 · replay 에 쓴다. 한 이벤트를 읽다 터지면 그 이벤트만 건너뛴다.
   */
  parseWebhookEvents(payload: unknown): {
    events: Array<{ event: NormalizedWebhookEvent; occurredAt: Date | null; source: unknown }>;
  } {
    const events: Array<{ event: NormalizedWebhookEvent; occurredAt: Date | null; source: unknown }> = [];
    const instagramPayload = payload as InstagramWebhookDto | null;
    if (!instagramPayload || instagramPayload.object !== 'instagram' || !Array.isArray(instagramPayload.entry)) {
      return { events };
    }

    for (const entry of instagramPayload.entry) {
      if (!entry || !Array.isArray(entry.messaging) || entry.messaging.length === 0) continue;
      const { messaging: _messaging, ...entryRest } = entry;
      for (const event of entry.messaging) {
        try {
          const parsed = this.parseMessagingEvent(event, entry.id);
          if (!parsed) continue;
          events.push({
            event: parsed,
            occurredAt: millisToDate(event?.timestamp),
            source: { object: 'instagram', entry: [{ ...entryRest, messaging: [event] }] },
          });
        } catch (error) {
          this.logger.error(
            `Failed to parse Instagram webhook event — 건너뛴다: ${redactDigits(error instanceof Error ? error.message : String(error))}`,
          );
        }
      }
    }
    return { events };
  }

  /**
   * Fetch messages from Instagram conversation
   * Uses Facebook Graph API for Instagram messaging
   */
  async fetchMessages(
    conversationId: string,
    options?: { limit?: number; before?: string },
  ): Promise<NormalizedMessage[]> {
    try {
      if (!this.accessToken) {
        throw new Error('Instagram access token not configured');
      }

      const limit = options?.limit ?? 50;
      let url = `${this.igBaseUrl}/${this.apiVersion}/${conversationId}?fields=messages{id,message,from,to,created_time}&limit=${limit}`;

      if (options?.before) {
        url += `&before=${options.before}`;
      }

      const response = await fetch(url, {
        headers: {
          Authorization: `Bearer ${this.accessToken}`,
        },
      });

      if (!response.ok) {
        const errorText = await response.text();
        this.logger.error(`Instagram API error: ${response.status} - ${redactDigits(errorText, 1000)}`);
        throw new Error(`Instagram API error: ${response.status}`);
      }

      const data = (await response.json()) as InstagramConversationResponse;
      const messages: NormalizedMessage[] = [];

      for (const conversation of data.data) {
        if (conversation.messages?.data) {
          for (const msg of conversation.messages.data) {
            messages.push({
              channelMessageId: msg.id,
              direction: this.determineDirectionById(msg.from.id),
              senderName: msg.from.username ?? msg.from.id,
              contentType: 'text',
              contentText: msg.message,
              timestamp: new Date(msg.created_time),
              metadata: {
                fromId: msg.from.id,
                toIds: msg.to.data.map((t) => t.id),
              },
            });
          }
        }
      }

      return messages;
    } catch (error) {
      this.logger.error('Failed to fetch Instagram messages', redactError(error));
      return [];
    }
  }

  /**
   * Verify webhook subscription
   */
  verifyWebhook(token: string): boolean {
    return token === this.webhookVerifyToken;
  }

  /**
   * Fetch Instagram user profile (username, name)
   * 1차: 직접 IGSID 프로필 조회 (graph.instagram.com)
   * 2차: Conversations API 참가자 정보 조회 (fallback)
   */
  async fetchUserProfile(
    userId: string,
    credentials?: AdapterCredentialsOverride,
  ): Promise<{
    id: string;
    username?: string;
    name?: string;
    profile_picture_url?: string;
  } | null> {
    const accessToken = credentials?.meta?.accessToken || this.accessToken;
    const igAccountId =
      credentials?.meta?.instagramBusinessAccountId || this.instagramBusinessAccountId;

    if (!accessToken) {
      this.logger.warn('Instagram access token not configured');
      return null;
    }

    if (this.isOverrideTokenExpired(credentials)) {
      this.logger.debug(`Skipping profile lookup for ${maskIdentifier(userId)}: access token expired`);
      return null;
    }

    // 1차: 직접 IGSID 프로필 조회
    const profile = await this.directProfileLookup(userId, accessToken);
    if (profile) return profile;

    // 2차: Conversations API로 참가자 정보 조회
    if (igAccountId) {
      const convProfile = await this.conversationParticipantLookup(
        igAccountId,
        userId,
        accessToken,
      );
      if (convProfile) return convProfile;
    }

    this.logger.warn(`Could not fetch profile for ${maskIdentifier(userId)} via any method`);
    return null;
  }

  /**
   * 채널 토큰이 만료됐나 (MW-401). 채널 토큰이 비어 기본 토큰으로 부르는 경우는 만료일이 그 토큰의 것이
   * 아니므로 보지 않는다.
   */
  private isOverrideTokenExpired(credentials?: AdapterCredentialsOverride): boolean {
    const expiresAt = credentials?.meta?.accessToken ? credentials.meta.accessTokenExpiresAt : null;
    return !!expiresAt && expiresAt.getTime() <= Date.now();
  }

  /**
   * 직접 IGSID 프로필 조회 (graph.instagram.com)
   */
  private async directProfileLookup(
    userId: string,
    accessToken: string,
  ): Promise<{
    id: string;
    username?: string;
    name?: string;
    profile_picture_url?: string;
  } | null> {
    try {
      const url = `${this.igBaseUrl}/${this.apiVersion}/${userId}?fields=name,username,profile_pic`;

      // 웹훅 응답(저장 뒤 200) 경로 위에 있다 — 시간 제한 없이 매달리면 Meta 응답이 늦어진다.
      const response = await fetch(url, {
        headers: { Authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(PROFILE_LOOKUP_TIMEOUT_MS),
      });

      if (!response.ok) {
        const errorBody = await response.text();
        this.logger.warn(
          `Direct profile lookup failed for ${maskIdentifier(userId)} (HTTP ${response.status}), trying conversations API. Body: ${redactDigits(errorBody, 1000)}`,
        );
        return null;
      }

      const data = (await response.json()) as {
        id: string;
        username?: string;
        name?: string;
        profile_pic?: string;
      };

      this.logger.log(`Fetched Instagram profile for ${maskIdentifier(data.id)}`);

      return {
        id: data.id,
        username: data.username,
        name: data.name,
        profile_picture_url: data.profile_pic,
      };
    } catch (error) {
      this.logger.error(`Direct profile lookup error for ${maskIdentifier(userId)}`, redactError(error));
      return null;
    }
  }

  /**
   * Conversations API를 통한 참가자 프로필 조회 (fallback)
   * 직접 IGSID 조회 실패 시, 메시징 컨텍스트 내 참가자 정보로 프로필을 가져옴
   */
  private async conversationParticipantLookup(
    igAccountId: string,
    userId: string,
    accessToken: string,
  ): Promise<{
    id: string;
    username?: string;
    name?: string;
    profile_picture_url?: string;
  } | null> {
    try {
      const url =
        `${this.igBaseUrl}/${this.apiVersion}/${igAccountId}/conversations` +
        `?user_id=${userId}&fields=participants`;

      const response = await fetch(url, {
        headers: { Authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(PROFILE_LOOKUP_TIMEOUT_MS),
      });

      if (!response.ok) {
        const errorBody = await response.text();
        this.logger.warn(
          `Conversation participant lookup failed for ${maskIdentifier(userId)} (HTTP ${response.status}): ${redactDigits(errorBody, 1000)}`,
        );
        return null;
      }

      const result = (await response.json()) as {
        data: Array<{
          participants?: {
            data: Array<{
              id: string;
              username?: string;
              name?: string;
              profile_pic?: string;
            }>;
          };
        }>;
      };

      // 대화 참가자 중 해당 userId와 일치하는 참가자 찾기
      for (const conversation of result.data) {
        const participant = conversation.participants?.data?.find(
          (p) => p.id === userId,
        );
        if (participant) {
          this.logger.log(
            `Fetched Instagram profile via conversations API for ${maskIdentifier(userId)}`,
          );
          return {
            id: participant.id,
            username: participant.username,
            name: participant.name,
            profile_picture_url: participant.profile_pic,
          };
        }
      }

      this.logger.warn(
        `Conversation participant lookup: no matching participant found for ${maskIdentifier(userId)}`,
      );
      return null;
    } catch (error) {
      this.logger.error(
        `Conversation participant lookup error for ${maskIdentifier(userId)}`,
        redactError(error),
      );
      return null;
    }
  }

  /**
   * Build message payload based on content type
   */
  private buildMessagePayload(content: MessageContent): Record<string, unknown> {
    switch (content.type) {
      case 'text':
        return { text: content.text };

      case 'image':
        return {
          attachment: {
            type: 'image',
            payload: {
              url: content.mediaUrl,
              is_reusable: true,
            },
          },
        };

      case 'file':
        return {
          attachment: {
            type: 'file',
            payload: {
              url: content.mediaUrl,
              is_reusable: true,
            },
          },
        };

      default:
        return { text: content.text ?? '' };
    }
  }

  /**
   * Parse individual messaging event
   * @param event - The messaging event from webhook
   * @param entryId - The entry ID (Instagram Business Account ID from webhook)
   */
  private parseMessagingEvent(
    event: InstagramMessagingEvent,
    entryId: string,
  ): NormalizedWebhookEvent | null {
    // Handle message event
    if (event.message && !event.message.is_deleted) {
      // CRM API로 보낸 echo는 skip (sendMessage에서 이미 저장됨)
      // app_id가 있으면 API 발송, 없으면 Instagram 앱에서 직접 발송
      if (event.message.is_echo && event.message.app_id) {
        return null;
      }

      // Use configured business account ID if available, otherwise fall back to entry ID
      const businessAccountId = this.instagramBusinessAccountId || entryId;
      const direction: MessageDirection =
        event.message.is_echo ? 'outbound' :
        (event.sender.id === businessAccountId ? 'outbound' : 'inbound');

      const contactIdentifier = direction === 'inbound' ? event.sender.id : event.recipient.id;

      // 지원되지 않는 메시지 유형 (전화번호 카드, 연락처 공유 등)
      if (event.message.is_unsupported) {
        return {
          type: 'message',
          channelConversationId: this.buildConversationId(contactIdentifier),
          contactIdentifier,
          channelAccountId: entryId,
          message: {
            channelMessageId: event.message.mid,
            direction,
            senderName: event.sender.id,
            contentType: 'text',
            contentText: '[지원되지 않는 메시지 유형입니다]',
            contentMediaUrl: undefined,
            replyToExternalId: event.message.reply_to?.mid,
            timestamp: new Date(event.timestamp),
            metadata: {
              isUnsupported: true,
              isEcho: !!event.message.is_echo,
              instagramEntryId: entryId,
            },
          },
        };
      }

      const contentType = this.determineContentType(event.message);
      const mediaUrl = this.extractMediaUrl(event.message);

      // Meta ad referral — present only when this DM originated from a Meta
      // "click to Instagram DM" ad; undefined for organic messages.
      const referral = this.parseReferral(event.message);

      return {
        type: 'message',
        channelConversationId: this.buildConversationId(contactIdentifier),
        contactIdentifier,
        channelAccountId: entryId,
        message: {
          channelMessageId: event.message.mid,
          direction,
          senderName: event.sender.id,
          contentType,
          contentText: event.message.text,
          contentMediaUrl: mediaUrl,
          replyToExternalId: event.message.reply_to?.mid,
          timestamp: new Date(event.timestamp),
          metadata: {
            isEcho: !!event.message.is_echo,
            isQuickReply: !!event.message.quick_reply,
            quickReplyPayload: event.message.quick_reply?.payload,
            instagramEntryId: entryId,
            ...(referral ? { referral } : {}),
          },
        },
      };
    }

    // Standalone Meta ad referral — fired when an ad opens the thread before the
    // user types. There is no message to attach metadata to, so we cannot emit a
    // normalized message event; the referral is captured on the user's first DM
    // (event.message.referral) instead. Log for observability and skip.
    if (event.referral && !event.message) {
      this.logger.debug(
        `Instagram standalone ad referral: ad_id=${event.referral.ad_id ?? 'n/a'}, sender=${maskIdentifier(event.sender.id)}`,
      );
      return null;
    }

    // Handle delivery event
    if (event.delivery) {
      return {
        type: 'status_update',
        channelConversationId: this.buildConversationId(event.sender.id),
        contactIdentifier: event.sender.id,
        channelAccountId: entryId,
        status: {
          messageId: event.delivery.mids[0] ?? '',
          status: 'delivered' as MessageStatus,
        },
      };
    }

    // Handle read event (watermark-based: all messages up to watermark timestamp are read)
    if (event.read) {
      return {
        type: 'status_update',
        channelConversationId: this.buildConversationId(event.sender.id),
        contactIdentifier: event.sender.id,
        channelAccountId: entryId,
        status: {
          messageId: '',
          status: 'read' as MessageStatus,
          watermark: event.read.watermark,
        },
      };
    }

    // Handle optin event — server middleware handles processing, package only logs
    if (event.optin) {
      this.logger.log(`Instagram optin event: type=${event.optin.type}, sender=${maskIdentifier(event.sender.id)}`);
      return null;
    }

    // Handle reaction event
    if (event.reaction) {
      const contactIdentifier = event.sender.id;
      return {
        type: 'reaction' as const,
        channelConversationId: this.buildConversationId(contactIdentifier),
        contactIdentifier,
        channelAccountId: entryId,
        reaction: {
          targetMessageId: event.reaction.mid,
          emoji: event.reaction.emoji || event.reaction.reaction || '',
          action: event.reaction.action,
        },
      };
    }

    return null;
  }

  /**
   * Extract Meta ad referral attributes from an inbound Instagram DM.
   *
   * Meta attaches `message.referral` ONLY when the DM originated from a Meta ad
   * that clicks to Instagram DM. For organic messages it is absent, so this
   * returns `undefined` and the message metadata is left byte-for-byte unchanged
   * — keeping behaviour identical for non-ad traffic across every consuming
   * service. Mapped into the shared {@link CtwaReferral} shape so downstream
   * consumers read ad attribution the same way regardless of channel.
   *
   * Meta IG referral payload:
   *   message.referral = {
   *     ref?, ad_id?, source? (e.g. "ADS"), type? (e.g. "OPEN_THREAD"),
   *     ads_context_data?: { ad_title?, photo_url?, video_url?, post_id? }
   *   }
   *
   * https://developers.facebook.com/docs/messenger-platform/instagram/features/ads
   */
  private parseReferral(message: InstagramMessage): CtwaReferral | undefined {
    const ref = message.referral;
    if (!ref) {
      return undefined;
    }

    const adContext = ref.ads_context_data;
    const entries: Array<[keyof CtwaReferral, string | undefined]> = [
      ['sourceId', ref.ad_id],
      ['sourceType', ref.source],
      ['sourceUrl', ref.ref],
      ['headline', adContext?.ad_title],
      ['mediaUrl', adContext?.photo_url ?? adContext?.video_url],
    ];

    const referral: CtwaReferral = {};
    for (const [key, value] of entries) {
      if (value !== undefined && value !== null && value !== '') {
        referral[key] = value;
      }
    }

    if (Object.keys(referral).length === 0) {
      return undefined;
    }

    this.logger.debug(
      `Instagram ad referral parsed: sourceId=${referral.sourceId ?? 'n/a'}`,
    );
    return referral;
  }

  /**
   * Determine content type from message
   */
  private determineContentType(
    message: InstagramMessagingEvent['message'],
  ): MessageContentType {
    if (!message?.attachments || message.attachments.length === 0) {
      return 'text';
    }

    const attachmentType = message.attachments[0].type;
    switch (attachmentType) {
      case 'image':
        return 'image';
      case 'video':
        return 'video';
      default:
        return 'file';
    }
  }

  /**
   * Extract media URL from message attachments
   */
  private extractMediaUrl(
    message: InstagramMessagingEvent['message'],
  ): string | undefined {
    if (!message?.attachments || message.attachments.length === 0) {
      return undefined;
    }
    return message.attachments[0].payload?.url;
  }

  /**
   * Build conversation ID from contact (customer) identifier
   */
  private buildConversationId(contactIdentifier: string): string {
    return `instagram:${contactIdentifier}`;
  }

  /**
   * Fetch messages from Instagram conversation by user ID (IGSID)
   * Uses Conversations API to find the conversation, then fetches messages
   */
  async fetchConversationMessages(
    userId: string,
    credentials?: AdapterCredentialsOverride,
  ): Promise<NormalizedMessage[]> {
    try {
      const resolved = this.resolveCredentials(credentials);
      if (!resolved.accessToken) {
        throw new Error('Instagram access token not configured');
      }
      const igAccountId = resolved.instagramBusinessAccountId || resolved.pageId;
      if (!igAccountId) {
        throw new Error('Instagram Business Account ID not configured');
      }

      // 1. Find conversation by user ID (limit 200 messages per page, default is only 25)
      const convUrl =
        `${this.igBaseUrl}/${this.apiVersion}/${igAccountId}/conversations` +
        `?user_id=${userId}&fields=messages.limit(200){id,message,from,to,created_time}`;

      const convResponse = await fetch(convUrl, {
        headers: { Authorization: `Bearer ${resolved.accessToken}` },
      });

      if (!convResponse.ok) {
        const errorText = await convResponse.text();
        this.logger.error(`Instagram Conversations API error: ${convResponse.status} - ${redactDigits(errorText, 1000)}`);
        throw new Error(`Instagram Conversations API error: ${convResponse.status}`);
      }

      const convData = (await convResponse.json()) as InstagramConversationResponse;
      const messages: NormalizedMessage[] = [];
      let truncated = false;

      for (const conversation of convData.data) {
        if (!conversation.messages?.data) continue;

        // Collect all message data including paginated results
        const allMessageData = [...conversation.messages.data];

        // Paginate through remaining messages (max 4 additional pages = ~1000 messages total)
        let nextUrl = conversation.messages.paging?.next;
        let pageCount = 0;
        const maxPages = 4;

        while (nextUrl && pageCount < maxPages) {
          pageCount++;
          this.logger.log(`Fetching messages page ${pageCount} for user ${maskIdentifier(userId)}`);

          const pageResponse = await fetch(nextUrl, {
            headers: { Authorization: `Bearer ${resolved.accessToken}` },
          });

          if (!pageResponse.ok) {
            this.logger.warn(`Failed to fetch messages page ${pageCount}: HTTP ${pageResponse.status}`);
            truncated = true;
            break;
          }

          const pageData = (await pageResponse.json()) as {
            data: Array<{
              id: string;
              message: string;
              from: { id: string; username?: string };
              to: { data: Array<{ id: string; username?: string }> };
              created_time: string;
            }>;
            paging?: {
              cursors: { before: string; after: string };
              next?: string;
            };
          };

          allMessageData.push(...pageData.data);
          nextUrl = pageData.paging?.next;
        }

        // Convert all messages to normalized format
        for (const msg of allMessageData) {
          const timestamp = new Date(msg.created_time);
          if (Number.isNaN(timestamp.getTime())) {
            this.logger.warn(`Skipping message ${msg.id} with invalid timestamp: ${msg.created_time}`);
            continue;
          }

          const direction = this.determineDirectionByIdWithOverride(
            msg.from.id,
            resolved.instagramBusinessAccountId,
          );
          messages.push({
            channelMessageId: msg.id,
            direction,
            senderName: msg.from.username ?? msg.from.id,
            contentType: 'text',
            contentText: msg.message,
            timestamp,
            metadata: {
              fromId: msg.from.id,
              toIds: msg.to.data.map((t) => t.id),
              ...(direction === 'outbound' ? { isEcho: true } : {}),
            },
          });
        }
      }

      const status = truncated ? '(truncated due to API error)' : '';
      this.logger.log(`Fetched ${messages.length} messages from Instagram for user ${maskIdentifier(userId)} ${status}`);
      return messages;
    } catch (error) {
      this.logger.error('Failed to fetch Instagram conversation messages', redactError(error));
      return [];
    }
  }

  /**
   * Determine direction with explicit business account ID override
   */
  private determineDirectionByIdWithOverride(
    senderId: string,
    businessAccountId?: string,
  ): MessageDirection {
    const effectiveId = businessAccountId || this.instagramBusinessAccountId;
    if (!effectiveId) return 'inbound';
    return senderId === effectiveId ? 'outbound' : 'inbound';
  }

  /**
   * Determine message direction based on sender ID
   * Compares against configured Instagram Business Account ID
   */
  private determineDirectionById(senderId: string): MessageDirection {
    // If no business account ID configured, default to inbound for safety
    if (!this.instagramBusinessAccountId) {
      return 'inbound';
    }
    // If sender is our business account, it's an outbound message
    return senderId === this.instagramBusinessAccountId ? 'outbound' : 'inbound';
  }

}

/** Meta Messenger · Instagram 웹훅 `timestamp` 는 밀리초 epoch 다(문서 예시 13자리). */
function millisToDate(value: unknown): Date | null {
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  const ms = Number(value);
  if (!Number.isFinite(ms) || ms <= 0) return null;
  const date = new Date(ms);
  return Number.isNaN(date.getTime()) ? null : date;
}
