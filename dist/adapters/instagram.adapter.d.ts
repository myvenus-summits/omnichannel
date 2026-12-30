import type { ChannelAdapter, AdapterCredentialsOverride } from './channel.adapter.interface';
import type { MessageContent, SendMessageResult, NormalizedWebhookEvent, NormalizedMessage, ChannelType } from '../types';
import { type OmnichannelModuleOptions } from '../interfaces';
export declare class InstagramAdapter implements ChannelAdapter {
    private readonly options?;
    private readonly logger;
    private readonly accessToken;
    private readonly appSecret;
    private readonly webhookVerifyToken;
    private readonly pageId;
    private readonly instagramBusinessAccountId;
    private readonly apiVersion;
    private readonly igBaseUrl;
    readonly channel: ChannelType;
    constructor(options?: OmnichannelModuleOptions | undefined);
    /**
     * Resolve credentials: override가 있으면 override 사용, 없으면 기본값 사용
     */
    private resolveCredentials;
    /**
     * Send a message via Instagram Messaging API (using Facebook Graph API)
     * https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login/messaging-api
     */
    sendMessage(to: string, content: MessageContent, credentials?: AdapterCredentialsOverride, options?: {
        messagingType?: 'RESPONSE' | 'MESSAGE_TAG';
    }): Promise<SendMessageResult>;
    /**
     * Send a template message (Instagram generic template)
     * Note: Instagram has limited template support compared to Messenger
     */
    sendTemplateMessage(to: string, templateId: string, variables: Record<string, string>, credentials?: AdapterCredentialsOverride): Promise<SendMessageResult>;
    /**
     * Parse Instagram webhook payload into normalized event
     */
    /**
     * 첫 이벤트 하나만. 웹훅 처리는 한 요청의 이벤트를 전부 돌려주는 `parseWebhookEvents` 를 쓴다.
     */
    parseWebhookPayload(payload: unknown): NormalizedWebhookEvent | null;
    /**
     * 한 요청의 이벤트를 전부 돌려준다(AXRND-188 3차 ③). Meta 는 여러 계정 · 여러 이벤트를 한 요청에 묶어
     * 보낼 수 있다(Graph 웹훅 문서: 최대 1,000건, 묶음은 보장되지 않음). 예전처럼 첫 이벤트만 읽으면 나머지가
     * 200 과 함께 사라진다.
     *
     * 이벤트마다 그 하나만 담은 본문(`source`)과 시각(`occurredAt`, Meta `timestamp` — 밀리초)을 함께 준다 —
     * 수신 격리 · replay 에 쓴다. 한 이벤트를 읽다 터지면 그 이벤트만 건너뛴다.
     */
    parseWebhookEvents(payload: unknown): {
        events: Array<{
            event: NormalizedWebhookEvent;
            occurredAt: Date | null;
            source: unknown;
        }>;
    };
    /**
     * Fetch messages from Instagram conversation
     * Uses Facebook Graph API for Instagram messaging
     */
    fetchMessages(conversationId: string, options?: {
        limit?: number;
        before?: string;
    }): Promise<NormalizedMessage[]>;
    /**
     * Verify webhook subscription
     */
    verifyWebhook(token: string): boolean;
    /**
     * Fetch Instagram user profile (username, name)
     * 1차: 직접 IGSID 프로필 조회 (graph.instagram.com)
     * 2차: Conversations API 참가자 정보 조회 (fallback)
     */
    fetchUserProfile(userId: string, credentials?: AdapterCredentialsOverride): Promise<{
        id: string;
        username?: string;
        name?: string;
        profile_picture_url?: string;
    } | null>;
    /**
     * 채널 토큰이 만료됐나 (MW-401). 채널 토큰이 비어 기본 토큰으로 부르는 경우는 만료일이 그 토큰의 것이
     * 아니므로 보지 않는다.
     */
    private isOverrideTokenExpired;
    /**
     * 직접 IGSID 프로필 조회 (graph.instagram.com)
     */
    private directProfileLookup;
    /**
     * Conversations API를 통한 참가자 프로필 조회 (fallback)
     * 직접 IGSID 조회 실패 시, 메시징 컨텍스트 내 참가자 정보로 프로필을 가져옴
     */
    private conversationParticipantLookup;
    /**
     * Build message payload based on content type
     */
    private buildMessagePayload;
    /**
     * Parse individual messaging event
     * @param event - The messaging event from webhook
     * @param entryId - The entry ID (Instagram Business Account ID from webhook)
     */
    private parseMessagingEvent;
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
    private parseReferral;
    /**
     * Determine content type from message
     */
    private determineContentType;
    /**
     * Extract media URL from message attachments
     */
    private extractMediaUrl;
    /**
     * Build conversation ID from contact (customer) identifier
     */
    private buildConversationId;
    /**
     * Fetch messages from Instagram conversation by user ID (IGSID)
     * Uses Conversations API to find the conversation, then fetches messages
     */
    fetchConversationMessages(userId: string, credentials?: AdapterCredentialsOverride): Promise<NormalizedMessage[]>;
    /**
     * Determine direction with explicit business account ID override
     */
    private determineDirectionByIdWithOverride;
    /**
     * Determine message direction based on sender ID
     * Compares against configured Instagram Business Account ID
     */
    private determineDirectionById;
}
//# sourceMappingURL=instagram.adapter.d.ts.map