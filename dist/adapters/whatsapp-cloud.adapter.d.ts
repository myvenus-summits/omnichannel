import type { ChannelAdapter, AdapterCredentialsOverride } from './channel.adapter.interface';
import type { ChannelType, InboundMediaRef, MessageContent, NormalizedMessage, NormalizedWebhookEvent, SendMessageResult } from '../types';
import { type OmnichannelModuleOptions } from '../interfaces';
import { type CloudWebhookParseResult, type DownloadedMedia, type WhatsAppCloudTemplate } from '../providers/whatsapp-cloud';
/** `WhatsAppCloudAdapter.sendTemplate` 의 선택 값(AXRND-506). */
export interface CloudTemplateSendOptions {
    /** 상태 웹훅에 그대로 돌아오는 값. 빈 값이면 싣지 않는다. 512자 상한. */
    bizOpaqueCallbackData?: string;
}
export declare class WhatsAppCloudAdapter implements ChannelAdapter {
    private readonly logger;
    private readonly defaults;
    readonly channel: ChannelType;
    constructor(options?: OmnichannelModuleOptions);
    sendMessage(to: string, content: MessageContent, credentials?: AdapterCredentialsOverride): Promise<SendMessageResult>;
    /**
     * `ChannelAdapter` 규약용. `templateId` 는 `cloud:<언어>:<이름>`(`encodeCloudTemplateId`) 이어야 한다 —
     * Twilio ContentSid 를 그대로 넘기면 거부한다. ContentSid 를 바꾸는 일은 `MessageService` 가
     * `whatsappCloudTemplateResolver` 로 한다.
     */
    sendTemplateMessage(to: string, templateId: string, variables: Record<string, string>, credentials?: AdapterCredentialsOverride): Promise<SendMessageResult>;
    /**
     * @param options.bizOpaqueCallbackData 상태 웹훅에 그대로 돌아오는 값(`MessageStatusHookEvent.bizOpaqueCallbackData`,
     *   AXRND-506) — 응답을 받기 전에 끊긴 발송을 호스트가 원장 행과 다시 잇는 데 쓴다. 512자를 넘으면 보내지 않는다.
     *   그 WABA 의 `messages` 를 구독한 앱은 모두 받는다 — 개인정보를 싣지 않는다.
     */
    sendTemplate(to: string, template: WhatsAppCloudTemplate, variables: Readonly<Record<string, string>>, credentials?: AdapterCredentialsOverride, options?: CloudTemplateSendOptions): Promise<SendMessageResult>;
    /**
     * `ChannelAdapter` 규약용 — 첫 이벤트만 돌려준다. 한 요청에 메시지 · 상태가 여럿 실려 오므로 수신
     * 처리는 `parseWebhookEvents` 를 쓴다.
     */
    parseWebhookPayload(payload: unknown): NormalizedWebhookEvent | null;
    parseWebhookEvents(payload: unknown): CloudWebhookParseResult;
    /** Cloud API 에는 메시지 목록 조회 API 가 없다. 수신 기록은 웹훅이 유일한 원천이다. */
    fetchMessages(): Promise<NormalizedMessage[]>;
    downloadMedia(media: InboundMediaRef, credentials?: AdapterCredentialsOverride): Promise<DownloadedMedia | null>;
    /**
     * 발송 · 다운로드에 쓰는 값만 합친다. 채널 값이 모듈 기본값보다 우선하고, 빈 값은 덮지 않는다.
     * 앱 시크릿 · 검증 토큰은 앱 단위라 모듈 옵션 값만 쓴다(컨트롤러).
     */
    private configOf;
    private envelopeOf;
    private post;
}
//# sourceMappingURL=whatsapp-cloud.adapter.d.ts.map