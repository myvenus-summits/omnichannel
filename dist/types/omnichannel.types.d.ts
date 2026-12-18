/**
 * Omnichannel Types
 */
export type ChannelType = 'whatsapp' | 'instagram' | 'line';
/**
 * WhatsApp 을 어느 공급사 경로로 주고받는지. 번호(채널 설정) 단위로 정한다(AXRND-188).
 * 값이 없으면 `twilio` 다 — 호스트가 이 값을 넣기 전에는 동작이 바뀌지 않는다.
 */
export type WhatsAppProvider = 'twilio' | 'meta_cloud';
/**
 * 공급사가 URL 대신 id 로 준 수신 미디어(WhatsApp Cloud API). 다운로드 URL 은 5분 뒤 만료되고 토큰이
 * 있어야 열리므로, 서비스 계층이 받자마자 내려받아 호스트의 `mediaUploader` 에 넘긴다.
 */
export interface InboundMediaRef {
    id: string;
    mimeType?: string;
    fileName?: string;
}
export type ConversationStatus = 'open' | 'closed' | 'snoozed';
export type MessageDirection = 'inbound' | 'outbound';
export type MessageContentType = 'text' | 'image' | 'video' | 'audio' | 'contact' | 'file' | 'template';
export type MessageStatus = 'pending' | 'sent' | 'delivered' | 'read' | 'failed';
export interface MessageContent {
    type: 'text' | 'image' | 'file';
    text?: string;
    mediaUrl?: string;
    replyToExternalId?: string;
}
export interface SendMessageResult {
    success: boolean;
    channelMessageId?: string;
    error?: string;
    /**
     * 공급사 오류 코드(Twilio 63xxx · Cloud API 13xxxx). 분류는 `classifyWhatsAppError`.
     * @since 1.11.0
     */
    errorCode?: number;
}
export interface NormalizedMessage {
    channelMessageId: string;
    direction: MessageDirection;
    senderName: string;
    contentType: MessageContentType;
    contentText?: string;
    contentMediaUrl?: string;
    /** URL 대신 id 로 온 미디어(Cloud API). 있으면 `contentMediaUrl` 은 비어 있다. */
    mediaRef?: InboundMediaRef;
    replyToExternalId?: string;
    timestamp: Date;
    metadata?: Record<string, unknown>;
}
/**
 * Click-to-WhatsApp (CTWA) ad referral attributes.
 *
 * Populated by channel adapters ONLY when an inbound message originated from a
 * Meta "Click to WhatsApp" ad (Instagram / Facebook). Surfaced on
 * `NormalizedMessage.metadata.referral` and persisted as-is in the message's
 * jsonb metadata, so any consuming service (mywave / myvenus / myderma) can
 * opt in to ad attribution by reading this object — no further changes to the
 * shared package are required, and non-ad traffic is completely unaffected.
 *
 * https://www.twilio.com/docs/messaging/guides/webhook-request
 */
export interface CtwaReferral {
    /** Meta-generated click ID. Forward to Meta Conversions API as `ctwa_clid`. */
    ctwaClid?: string;
    /** Meta/WhatsApp ID of the source ad (identifies the ad/campaign). */
    sourceId?: string;
    /** Type of the source ad. */
    sourceType?: string;
    /** URL referenced by the ad. */
    sourceUrl?: string;
    /** Ad headline text. */
    headline?: string;
    /** Ad body text. */
    body?: string;
    /** Meta/WhatsApp ID of the ad media (not a Twilio Media SID). */
    mediaId?: string;
    /** Content type of the ad media. */
    mediaContentType?: string;
    /** URL of the ad media. */
    mediaUrl?: string;
    /** Number of media items in the ad. */
    numMedia?: string;
}
export interface NormalizedWebhookEvent {
    type: 'message' | 'status_update' | 'conversation_created' | 'reaction';
    channelConversationId: string;
    contactIdentifier: string;
    contactName?: string;
    channelAccountId?: string;
    message?: NormalizedMessage;
    status?: {
        messageId: string;
        status: MessageStatus;
        watermark?: number;
        errorCode?: number;
        errorMessage?: string;
        /** Cloud API 상태의 `biz_opaque_callback_data` — 보낼 때 실은 값 그대로(AXRND-506). */
        bizOpaqueCallbackData?: string;
    };
    reaction?: {
        targetMessageId: string;
        emoji: string;
        action: 'react' | 'unreact';
    };
}
//# sourceMappingURL=omnichannel.types.d.ts.map