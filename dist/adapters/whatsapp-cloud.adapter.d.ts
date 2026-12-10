import type { ChannelAdapter, AdapterCredentialsOverride } from './channel.adapter.interface';
import type { ChannelType, InboundMediaRef, MessageContent, NormalizedMessage, NormalizedWebhookEvent, SendMessageResult } from '../types';
import { type OmnichannelModuleOptions } from '../interfaces';
import { type CloudWebhookParseResult, type DownloadedMedia, type WhatsAppCloudTemplate } from '../providers/whatsapp-cloud';
/**
 * WhatsApp Cloud API(Meta 직결) 어댑터 — AXRND-188.
 *
 * Twilio 어댑터(`WhatsAppAdapter`)와 같은 `whatsapp` 채널을 맡는다. 어느 쪽을 쓸지는 채널 설정의
 * `whatsappProvider` 로 `MessageService` 가 고른다. Graph 호출 · 웹훅 파싱 · 서명은 Nest 에 기대지 않는
 * `src/providers/whatsapp-cloud/` 에 있고, 이 클래스는 설정을 합쳐 그것을 부르는 얇은 층이다.
 */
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
    sendTemplate(to: string, template: WhatsAppCloudTemplate, variables: Readonly<Record<string, string>>, credentials?: AdapterCredentialsOverride): Promise<SendMessageResult>;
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