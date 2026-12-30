import { Injectable, Logger, Inject, Optional } from '@nestjs/common';
import type { ChannelAdapter, AdapterCredentialsOverride } from './channel.adapter.interface';
import type {
  ChannelType,
  InboundMediaRef,
  MessageContent,
  NormalizedMessage,
  NormalizedWebhookEvent,
  SendMessageResult,
} from '../types';
import {
  OMNICHANNEL_MODULE_OPTIONS,
  type OmnichannelModuleOptions,
  type WhatsAppCloudConfig,
} from '../interfaces';
import {
  BIZ_OPAQUE_CALLBACK_DATA_MAX_LENGTH,
  buildMediaPayload,
  buildTemplatePayload,
  buildTextPayload,
  callGraph,
  downloadWhatsAppMedia,
  formatGraphError,
  graphRoot,
  isAuthenticationTemplate,
  isBsuid,
  isMarketingTemplate,
  parseCloudTemplateId,
  parseWhatsAppCloudWebhook,
  toCloudRecipient,
  type CloudWebhookParseResult,
  type DownloadedMedia,
  type WhatsAppCloudTemplate,
} from '../providers/whatsapp-cloud';
import { maskMessageId, redactDigits } from '../utils/redact';

/**
 * WhatsApp Cloud API(Meta 직결) 어댑터 — AXRND-188.
 *
 * Twilio 어댑터(`WhatsAppAdapter`)와 같은 `whatsapp` 채널을 맡는다. 어느 쪽을 쓸지는 채널 설정의
 * `whatsappProvider` 로 `MessageService` 가 고른다. Graph 호출 · 웹훅 파싱 · 서명은 Nest 에 기대지 않는
 * `src/providers/whatsapp-cloud/` 에 있고, 이 클래스는 설정을 합쳐 그것을 부르는 얇은 층이다.
 */
/** 발송 · 다운로드에 쓰는 값. 앱 시크릿 · 검증 토큰은 앱 단위라 여기 없다(컨트롤러가 모듈 옵션에서 읽는다). */
type SendConfig = Pick<WhatsAppCloudConfig, 'accessToken' | 'phoneNumberId' | 'messagingAccountId' | 'graphApiVersion'>;

/** 발송 엔드포인트 — 번호 id 뒤의 경로. `marketing_messages` 는 마케팅 템플릿 전용(MM API). */
type SendRoute = 'messages' | 'marketing_messages';

/** `WhatsAppCloudAdapter.sendTemplate` 의 선택 값(AXRND-506). */
export interface CloudTemplateSendOptions {
  /** 상태 웹훅에 그대로 돌아오는 값. 빈 값이면 싣지 않는다. 512자 상한. */
  bizOpaqueCallbackData?: string;
}

const RECIPIENT_ERROR = '수신자가 비어 있거나 번호 · BSUID 모양이 아니다';

@Injectable()
export class WhatsAppCloudAdapter implements ChannelAdapter {
  private readonly logger = new Logger(WhatsAppCloudAdapter.name);
  private readonly defaults: WhatsAppCloudConfig;

  readonly channel: ChannelType = 'whatsapp';

  constructor(
    @Optional()
    @Inject(OMNICHANNEL_MODULE_OPTIONS)
    options?: OmnichannelModuleOptions,
  ) {
    this.defaults = options?.whatsappCloud ?? {};
  }

  async sendMessage(
    to: string,
    content: MessageContent,
    credentials?: AdapterCredentialsOverride,
  ): Promise<SendMessageResult> {
    const recipient = toCloudRecipient(to);
    if (!recipient) return { success: false, error: RECIPIENT_ERROR };

    const extra = this.envelopeOf(content.replyToExternalId, credentials);
    let payload: Record<string, unknown>;
    if (content.type === 'text') {
      if (!content.text) return { success: false, error: 'Message must have text body or media URL' };
      payload = buildTextPayload(recipient, content.text, extra);
    } else if (content.mediaUrl) {
      payload = buildMediaPayload(
        recipient,
        content.type === 'image' ? 'image' : 'document',
        content.mediaUrl,
        content.text,
        extra,
      );
    } else {
      return { success: false, error: 'Message must have text body or media URL' };
    }

    return this.post(payload, credentials, 'message');
  }

  /**
   * `ChannelAdapter` 규약용. `templateId` 는 `cloud:<언어>:<이름>`(`encodeCloudTemplateId`) 이어야 한다 —
   * Twilio ContentSid 를 그대로 넘기면 거부한다. ContentSid 를 바꾸는 일은 `MessageService` 가
   * `whatsappCloudTemplateResolver` 로 한다.
   */
  async sendTemplateMessage(
    to: string,
    templateId: string,
    variables: Record<string, string>,
    credentials?: AdapterCredentialsOverride,
  ): Promise<SendMessageResult> {
    const ref = parseCloudTemplateId(templateId);
    if (!ref) {
      return {
        success: false,
        error: 'Cloud API 템플릿 참조가 아니다(cloud:<언어>:<이름>) — whatsappCloudTemplateResolver 로 바꿔서 넘긴다',
      };
    }
    return this.sendTemplate(to, ref, variables, credentials);
  }

  /**
   * @param options.bizOpaqueCallbackData 상태 웹훅에 그대로 돌아오는 값(`MessageStatusHookEvent.bizOpaqueCallbackData`,
   *   AXRND-506) — 응답을 받기 전에 끊긴 발송을 호스트가 원장 행과 다시 잇는 데 쓴다. 512자를 넘으면 보내지 않는다.
   *   그 WABA 의 `messages` 를 구독한 앱은 모두 받는다 — 개인정보를 싣지 않는다.
   */
  async sendTemplate(
    to: string,
    template: WhatsAppCloudTemplate,
    variables: Readonly<Record<string, string>>,
    credentials?: AdapterCredentialsOverride,
    options?: CloudTemplateSendOptions,
  ): Promise<SendMessageResult> {
    const recipient = toCloudRecipient(to);
    if (!recipient) return { success: false, error: RECIPIENT_ERROR };
    if (!template.name || !template.language) {
      return { success: false, error: '템플릿 이름 · 언어가 비어 있다' };
    }
    if (isBsuid(recipient) && isAuthenticationTemplate(template)) {
      return { success: false, error: '번호 없는 고객(BSUID)에게는 인증 템플릿을 보낼 수 없다(Meta 131062)' };
    }
    const opaque = options?.bizOpaqueCallbackData;
    if (opaque && opaque.length > BIZ_OPAQUE_CALLBACK_DATA_MAX_LENGTH) {
      return {
        success: false,
        error: `bizOpaqueCallbackData 가 ${BIZ_OPAQUE_CALLBACK_DATA_MAX_LENGTH}자를 넘는다(${opaque.length}자)`,
      };
    }
    const payload = buildTemplatePayload(recipient, template, variables, {
      ...this.envelopeOf(undefined, credentials),
      ...(opaque ? { bizOpaqueCallbackData: opaque } : {}),
    });
    // 마케팅 템플릿은 Marketing Messages API 로(옵션을 켠 호스트만). 온보딩 전 계정은 Meta 가 Cloud API 로 돌린다.
    const marketing = this.defaults.marketingMessages === true && isMarketingTemplate(template);
    const route: SendRoute = marketing ? 'marketing_messages' : 'messages';
    // 변수 값(고객 이름 · 예약 시각)은 로그에 남기지 않는다 — 템플릿 이름 · 키만.
    // Meta 는 상태 웹훅에서 경로를 가르려면 메시지 id 마다 보낸 경로를 남기라고 한다 — 라벨에 싣는다.
    return this.post(
      marketing ? { ...payload, product_policy: 'CLOUD_API_FALLBACK' } : payload,
      credentials,
      `template ${template.name}/${template.language} via ${route}`,
      route,
    );
  }

  /**
   * `ChannelAdapter` 규약용 — 첫 이벤트만 돌려준다. 한 요청에 메시지 · 상태가 여럿 실려 오므로 수신
   * 처리는 `parseWebhookEvents` 를 쓴다.
   */
  parseWebhookPayload(payload: unknown): NormalizedWebhookEvent | null {
    return parseWhatsAppCloudWebhook(payload).events[0]?.event ?? null;
  }

  parseWebhookEvents(payload: unknown): CloudWebhookParseResult {
    return parseWhatsAppCloudWebhook(payload);
  }

  /** Cloud API 에는 메시지 목록 조회 API 가 없다. 수신 기록은 웹훅이 유일한 원천이다. */
  async fetchMessages(): Promise<NormalizedMessage[]> {
    this.logger.debug('Cloud API 는 메시지 목록 조회를 지원하지 않는다 — 동기화 건너뜀');
    return [];
  }

  async downloadMedia(
    media: InboundMediaRef,
    credentials?: AdapterCredentialsOverride,
  ): Promise<DownloadedMedia | null> {
    const config = this.configOf(credentials);
    if (!config.accessToken) {
      this.logger.warn(`미디어 ${media.id} 를 받을 토큰이 없다`);
      return null;
    }
    return downloadWhatsAppMedia(media.id, config.accessToken, {
      graphApiVersion: config.graphApiVersion,
    });
  }

  /**
   * 발송 · 다운로드에 쓰는 값만 합친다. 채널 값이 모듈 기본값보다 우선하고, 빈 값은 덮지 않는다.
   * 앱 시크릿 · 검증 토큰은 앱 단위라 모듈 옵션 값만 쓴다(컨트롤러).
   */
  private configOf(credentials?: AdapterCredentialsOverride): SendConfig {
    const channel = credentials?.whatsappCloud ?? {};
    const pick = (key: 'accessToken' | 'phoneNumberId' | 'messagingAccountId' | 'graphApiVersion') =>
      channel[key] || this.defaults[key] || undefined;
    return {
      accessToken: pick('accessToken'),
      phoneNumberId: pick('phoneNumberId'),
      messagingAccountId: pick('messagingAccountId'),
      graphApiVersion: pick('graphApiVersion'),
    };
  }

  private envelopeOf(
    replyToExternalId: string | undefined,
    credentials?: AdapterCredentialsOverride,
  ): { replyToExternalId?: string; messagingAccountId?: string } {
    const { messagingAccountId } = this.configOf(credentials);
    return {
      ...(replyToExternalId ? { replyToExternalId } : {}),
      ...(messagingAccountId ? { messagingAccountId } : {}),
    };
  }

  private async post(
    payload: Record<string, unknown>,
    credentials: AdapterCredentialsOverride | undefined,
    label: string,
    route: SendRoute = 'messages',
  ): Promise<SendMessageResult> {
    const config = this.configOf(credentials);
    if (!config.accessToken || !config.phoneNumberId) {
      return { success: false, error: 'WhatsApp Cloud API accessToken 또는 phoneNumberId 가 설정되지 않았다' };
    }

    const response = await callGraph<{ messages?: Array<{ id?: unknown }> }>(
      `${graphRoot(config.graphApiVersion)}/${encodeURIComponent(config.phoneNumberId)}/${route}`,
      { method: 'POST', accessToken: config.accessToken, body: payload },
    );

    if (response.retriedAfter !== undefined) {
      this.logger.warn(`Cloud API ${label} 연결 실패로 다시 시도함: ${redactDigits(response.retriedAfter, 1000)}`);
    }
    if (!response.ok) {
      const error = formatGraphError(response.error);
      this.logger.error(`Cloud API ${label} 발송 실패: ${redactDigits(error, 1000)}`);
      return {
        success: false,
        error,
        ...(response.error?.code !== undefined ? { errorCode: response.error.code } : {}),
      };
    }

    const id = response.body?.messages?.[0]?.id;
    if (typeof id !== 'string' || id === '') {
      this.logger.error(`Cloud API ${label} 응답에 메시지 id 가 없다`);
      return { success: false, error: 'Cloud API 응답에 메시지 id 가 없다' };
    }
    this.logger.log(`Cloud API ${label} 발송: ${maskMessageId(id)}`);
    return { success: true, channelMessageId: id };
  }
}
