"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
var __param = (this && this.__param) || function (paramIndex, decorator) {
    return function (target, key) { decorator(target, key, paramIndex); }
};
var InstagramAdapter_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.InstagramAdapter = void 0;
const common_1 = require("@nestjs/common");
const interfaces_1 = require("../interfaces");
const redact_1 = require("../utils/redact");
/** 프로필 조회 한 번의 상한. 두 번(직접 · 대화 참여자) 까지 부르므로 웹훅 응답은 최대 약 10초 늦어진다. */
const PROFILE_LOOKUP_TIMEOUT_MS = 5_000;
let InstagramAdapter = InstagramAdapter_1 = class InstagramAdapter {
    options;
    logger = new common_1.Logger(InstagramAdapter_1.name);
    accessToken;
    appSecret;
    webhookVerifyToken;
    pageId;
    instagramBusinessAccountId;
    apiVersion = 'v24.0';
    igBaseUrl = 'https://graph.instagram.com';
    channel = 'instagram';
    constructor(options) {
        this.options = options;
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
    resolveCredentials(credentials) {
        const meta = credentials?.meta;
        return {
            accessToken: meta?.accessToken || this.accessToken,
            pageId: meta?.pageId || this.pageId,
            instagramBusinessAccountId: meta?.instagramBusinessAccountId || this.instagramBusinessAccountId,
        };
    }
    /**
     * Send a message via Instagram Messaging API (using Facebook Graph API)
     * https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login/messaging-api
     */
    async sendMessage(to, content, credentials, options) {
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
            const requestBody = {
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
            const result = (await response.json());
            if (!response.ok || result.error) {
                this.logger.error('Instagram API error', (0, redact_1.redactError)(result.error));
                return {
                    success: false,
                    error: result.error?.message ?? 'Unknown Instagram API error',
                };
            }
            this.logger.log(`Message sent to Instagram user ${(0, redact_1.maskIdentifier)(to)} via ${endpointId}: ${result.message_id}`);
            return {
                success: true,
                channelMessageId: result.message_id,
            };
        }
        catch (error) {
            this.logger.error('Failed to send Instagram message', (0, redact_1.redactError)(error));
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
    async sendTemplateMessage(to, templateId, variables, credentials) {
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
            const result = (await response.json());
            if (!response.ok || result.error) {
                this.logger.error('Instagram template API error', (0, redact_1.redactError)(result.error));
                return {
                    success: false,
                    error: result.error?.message ?? 'Unknown Instagram API error',
                };
            }
            this.logger.log(`Template message sent to ${(0, redact_1.maskIdentifier)(to)}: ${result.message_id}`);
            return {
                success: true,
                channelMessageId: result.message_id,
            };
        }
        catch (error) {
            this.logger.error('Failed to send Instagram template message', (0, redact_1.redactError)(error));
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
    parseWebhookPayload(payload) {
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
    parseWebhookEvents(payload) {
        const events = [];
        const instagramPayload = payload;
        if (!instagramPayload || instagramPayload.object !== 'instagram' || !Array.isArray(instagramPayload.entry)) {
            return { events };
        }
        for (const entry of instagramPayload.entry) {
            if (!entry || !Array.isArray(entry.messaging) || entry.messaging.length === 0)
                continue;
            const { messaging: _messaging, ...entryRest } = entry;
            for (const event of entry.messaging) {
                try {
                    const parsed = this.parseMessagingEvent(event, entry.id);
                    if (!parsed)
                        continue;
                    events.push({
                        event: parsed,
                        occurredAt: millisToDate(event?.timestamp),
                        source: { object: 'instagram', entry: [{ ...entryRest, messaging: [event] }] },
                    });
                }
                catch (error) {
                    this.logger.error(`Failed to parse Instagram webhook event — 건너뛴다: ${(0, redact_1.redactDigits)(error instanceof Error ? error.message : String(error))}`);
                }
            }
        }
        return { events };
    }
    /**
     * Fetch messages from Instagram conversation
     * Uses Facebook Graph API for Instagram messaging
     */
    async fetchMessages(conversationId, options) {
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
                this.logger.error(`Instagram API error: ${response.status} - ${(0, redact_1.redactDigits)(errorText, 1000)}`);
                throw new Error(`Instagram API error: ${response.status}`);
            }
            const data = (await response.json());
            const messages = [];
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
        }
        catch (error) {
            this.logger.error('Failed to fetch Instagram messages', (0, redact_1.redactError)(error));
            return [];
        }
    }
    /**
     * Verify webhook subscription
     */
    verifyWebhook(token) {
        return token === this.webhookVerifyToken;
    }
    /**
     * Fetch Instagram user profile (username, name)
     * 1차: 직접 IGSID 프로필 조회 (graph.instagram.com)
     * 2차: Conversations API 참가자 정보 조회 (fallback)
     */
    async fetchUserProfile(userId, credentials) {
        const accessToken = credentials?.meta?.accessToken || this.accessToken;
        const igAccountId = credentials?.meta?.instagramBusinessAccountId || this.instagramBusinessAccountId;
        if (!accessToken) {
            this.logger.warn('Instagram access token not configured');
            return null;
        }
        if (this.isOverrideTokenExpired(credentials)) {
            this.logger.debug(`Skipping profile lookup for ${(0, redact_1.maskIdentifier)(userId)}: access token expired`);
            return null;
        }
        // 1차: 직접 IGSID 프로필 조회
        const profile = await this.directProfileLookup(userId, accessToken);
        if (profile)
            return profile;
        // 2차: Conversations API로 참가자 정보 조회
        if (igAccountId) {
            const convProfile = await this.conversationParticipantLookup(igAccountId, userId, accessToken);
            if (convProfile)
                return convProfile;
        }
        this.logger.warn(`Could not fetch profile for ${(0, redact_1.maskIdentifier)(userId)} via any method`);
        return null;
    }
    /**
     * 채널 토큰이 만료됐나 (MW-401). 채널 토큰이 비어 기본 토큰으로 부르는 경우는 만료일이 그 토큰의 것이
     * 아니므로 보지 않는다.
     */
    isOverrideTokenExpired(credentials) {
        const expiresAt = credentials?.meta?.accessToken ? credentials.meta.accessTokenExpiresAt : null;
        return !!expiresAt && expiresAt.getTime() <= Date.now();
    }
    /**
     * 직접 IGSID 프로필 조회 (graph.instagram.com)
     */
    async directProfileLookup(userId, accessToken) {
        try {
            const url = `${this.igBaseUrl}/${this.apiVersion}/${userId}?fields=name,username,profile_pic`;
            // 웹훅 응답(저장 뒤 200) 경로 위에 있다 — 시간 제한 없이 매달리면 Meta 응답이 늦어진다.
            const response = await fetch(url, {
                headers: { Authorization: `Bearer ${accessToken}` },
                signal: AbortSignal.timeout(PROFILE_LOOKUP_TIMEOUT_MS),
            });
            if (!response.ok) {
                const errorBody = await response.text();
                this.logger.warn(`Direct profile lookup failed for ${(0, redact_1.maskIdentifier)(userId)} (HTTP ${response.status}), trying conversations API. Body: ${(0, redact_1.redactDigits)(errorBody, 1000)}`);
                return null;
            }
            const data = (await response.json());
            this.logger.log(`Fetched Instagram profile for ${(0, redact_1.maskIdentifier)(data.id)}`);
            return {
                id: data.id,
                username: data.username,
                name: data.name,
                profile_picture_url: data.profile_pic,
            };
        }
        catch (error) {
            this.logger.error(`Direct profile lookup error for ${(0, redact_1.maskIdentifier)(userId)}`, (0, redact_1.redactError)(error));
            return null;
        }
    }
    /**
     * Conversations API를 통한 참가자 프로필 조회 (fallback)
     * 직접 IGSID 조회 실패 시, 메시징 컨텍스트 내 참가자 정보로 프로필을 가져옴
     */
    async conversationParticipantLookup(igAccountId, userId, accessToken) {
        try {
            const url = `${this.igBaseUrl}/${this.apiVersion}/${igAccountId}/conversations` +
                `?user_id=${userId}&fields=participants`;
            const response = await fetch(url, {
                headers: { Authorization: `Bearer ${accessToken}` },
                signal: AbortSignal.timeout(PROFILE_LOOKUP_TIMEOUT_MS),
            });
            if (!response.ok) {
                const errorBody = await response.text();
                this.logger.warn(`Conversation participant lookup failed for ${(0, redact_1.maskIdentifier)(userId)} (HTTP ${response.status}): ${(0, redact_1.redactDigits)(errorBody, 1000)}`);
                return null;
            }
            const result = (await response.json());
            // 대화 참가자 중 해당 userId와 일치하는 참가자 찾기
            for (const conversation of result.data) {
                const participant = conversation.participants?.data?.find((p) => p.id === userId);
                if (participant) {
                    this.logger.log(`Fetched Instagram profile via conversations API for ${(0, redact_1.maskIdentifier)(userId)}`);
                    return {
                        id: participant.id,
                        username: participant.username,
                        name: participant.name,
                        profile_picture_url: participant.profile_pic,
                    };
                }
            }
            this.logger.warn(`Conversation participant lookup: no matching participant found for ${(0, redact_1.maskIdentifier)(userId)}`);
            return null;
        }
        catch (error) {
            this.logger.error(`Conversation participant lookup error for ${(0, redact_1.maskIdentifier)(userId)}`, (0, redact_1.redactError)(error));
            return null;
        }
    }
    /**
     * Build message payload based on content type
     */
    buildMessagePayload(content) {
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
    parseMessagingEvent(event, entryId) {
        // Handle message event
        if (event.message && !event.message.is_deleted) {
            // CRM API로 보낸 echo는 skip (sendMessage에서 이미 저장됨)
            // app_id가 있으면 API 발송, 없으면 Instagram 앱에서 직접 발송
            if (event.message.is_echo && event.message.app_id) {
                return null;
            }
            // Use configured business account ID if available, otherwise fall back to entry ID
            const businessAccountId = this.instagramBusinessAccountId || entryId;
            const direction = event.message.is_echo ? 'outbound' :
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
            this.logger.debug(`Instagram standalone ad referral: ad_id=${event.referral.ad_id ?? 'n/a'}, sender=${(0, redact_1.maskIdentifier)(event.sender.id)}`);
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
                    status: 'delivered',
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
                    status: 'read',
                    watermark: event.read.watermark,
                },
            };
        }
        // Handle optin event — server middleware handles processing, package only logs
        if (event.optin) {
            this.logger.log(`Instagram optin event: type=${event.optin.type}, sender=${(0, redact_1.maskIdentifier)(event.sender.id)}`);
            return null;
        }
        // Handle reaction event
        if (event.reaction) {
            const contactIdentifier = event.sender.id;
            return {
                type: 'reaction',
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
    parseReferral(message) {
        const ref = message.referral;
        if (!ref) {
            return undefined;
        }
        const adContext = ref.ads_context_data;
        const entries = [
            ['sourceId', ref.ad_id],
            ['sourceType', ref.source],
            ['sourceUrl', ref.ref],
            ['headline', adContext?.ad_title],
            ['mediaUrl', adContext?.photo_url ?? adContext?.video_url],
        ];
        const referral = {};
        for (const [key, value] of entries) {
            if (value !== undefined && value !== null && value !== '') {
                referral[key] = value;
            }
        }
        if (Object.keys(referral).length === 0) {
            return undefined;
        }
        this.logger.debug(`Instagram ad referral parsed: sourceId=${referral.sourceId ?? 'n/a'}`);
        return referral;
    }
    /**
     * Determine content type from message
     */
    determineContentType(message) {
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
    extractMediaUrl(message) {
        if (!message?.attachments || message.attachments.length === 0) {
            return undefined;
        }
        return message.attachments[0].payload?.url;
    }
    /**
     * Build conversation ID from contact (customer) identifier
     */
    buildConversationId(contactIdentifier) {
        return `instagram:${contactIdentifier}`;
    }
    /**
     * Fetch messages from Instagram conversation by user ID (IGSID)
     * Uses Conversations API to find the conversation, then fetches messages
     */
    async fetchConversationMessages(userId, credentials) {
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
            const convUrl = `${this.igBaseUrl}/${this.apiVersion}/${igAccountId}/conversations` +
                `?user_id=${userId}&fields=messages.limit(200){id,message,from,to,created_time}`;
            const convResponse = await fetch(convUrl, {
                headers: { Authorization: `Bearer ${resolved.accessToken}` },
            });
            if (!convResponse.ok) {
                const errorText = await convResponse.text();
                this.logger.error(`Instagram Conversations API error: ${convResponse.status} - ${(0, redact_1.redactDigits)(errorText, 1000)}`);
                throw new Error(`Instagram Conversations API error: ${convResponse.status}`);
            }
            const convData = (await convResponse.json());
            const messages = [];
            let truncated = false;
            for (const conversation of convData.data) {
                if (!conversation.messages?.data)
                    continue;
                // Collect all message data including paginated results
                const allMessageData = [...conversation.messages.data];
                // Paginate through remaining messages (max 4 additional pages = ~1000 messages total)
                let nextUrl = conversation.messages.paging?.next;
                let pageCount = 0;
                const maxPages = 4;
                while (nextUrl && pageCount < maxPages) {
                    pageCount++;
                    this.logger.log(`Fetching messages page ${pageCount} for user ${(0, redact_1.maskIdentifier)(userId)}`);
                    const pageResponse = await fetch(nextUrl, {
                        headers: { Authorization: `Bearer ${resolved.accessToken}` },
                    });
                    if (!pageResponse.ok) {
                        this.logger.warn(`Failed to fetch messages page ${pageCount}: HTTP ${pageResponse.status}`);
                        truncated = true;
                        break;
                    }
                    const pageData = (await pageResponse.json());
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
                    const direction = this.determineDirectionByIdWithOverride(msg.from.id, resolved.instagramBusinessAccountId);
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
            this.logger.log(`Fetched ${messages.length} messages from Instagram for user ${(0, redact_1.maskIdentifier)(userId)} ${status}`);
            return messages;
        }
        catch (error) {
            this.logger.error('Failed to fetch Instagram conversation messages', (0, redact_1.redactError)(error));
            return [];
        }
    }
    /**
     * Determine direction with explicit business account ID override
     */
    determineDirectionByIdWithOverride(senderId, businessAccountId) {
        const effectiveId = businessAccountId || this.instagramBusinessAccountId;
        if (!effectiveId)
            return 'inbound';
        return senderId === effectiveId ? 'outbound' : 'inbound';
    }
    /**
     * Determine message direction based on sender ID
     * Compares against configured Instagram Business Account ID
     */
    determineDirectionById(senderId) {
        // If no business account ID configured, default to inbound for safety
        if (!this.instagramBusinessAccountId) {
            return 'inbound';
        }
        // If sender is our business account, it's an outbound message
        return senderId === this.instagramBusinessAccountId ? 'outbound' : 'inbound';
    }
};
exports.InstagramAdapter = InstagramAdapter;
exports.InstagramAdapter = InstagramAdapter = InstagramAdapter_1 = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, common_1.Optional)()),
    __param(0, (0, common_1.Inject)(interfaces_1.OMNICHANNEL_MODULE_OPTIONS)),
    __metadata("design:paramtypes", [Object])
], InstagramAdapter);
/** Meta Messenger · Instagram 웹훅 `timestamp` 는 밀리초 epoch 다(문서 예시 13자리). */
function millisToDate(value) {
    if (typeof value !== 'number' && typeof value !== 'string')
        return null;
    const ms = Number(value);
    if (!Number.isFinite(ms) || ms <= 0)
        return null;
    const date = new Date(ms);
    return Number.isNaN(date.getTime()) ? null : date;
}
//# sourceMappingURL=instagram.adapter.js.map