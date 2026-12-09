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
var WebhookService_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.WebhookService = void 0;
exports.isPlaceholderContactName = isPlaceholderContactName;
exports.isAdReferral = isAdReferral;
exports.shouldReplaceConversationReferral = shouldReplaceConversationReferral;
const common_1 = require("@nestjs/common");
const whatsapp_adapter_1 = require("../adapters/whatsapp.adapter");
const instagram_adapter_1 = require("../adapters/instagram.adapter");
const omnichannel_gateway_1 = require("../gateways/omnichannel.gateway");
const conversation_service_1 = require("./conversation.service");
const message_service_1 = require("./message.service");
const interfaces_1 = require("../interfaces");
const unique_violation_1 = require("./unique-violation");
/**
 * 아직 "실명"이 아닌 대화 이름인지 판정한다.
 *
 * 비어 있거나, 식별자/전화번호를 그대로 넣어둔 경우를 placeholder 로 본다:
 *   - null / '' / 공백
 *   - '+61417460236', '821020252266' 같은 번호 (웹훅 유실분 백필이 이렇게 채운다)
 *   - 'whatsapp:+61417460236' 처럼 채널 접두어가 붙은 식별자
 *
 * 실명이 이미 있으면 false 를 돌려 덮어쓰지 않게 한다.
 */
function isPlaceholderContactName(name) {
    const v = (name ?? '').trim();
    if (!v)
        return true;
    const bare = v.replace(/^(whatsapp|instagram|messenger):/i, '').trim();
    return /^\+?[\d\s().-]+$/.test(bare);
}
function nonEmptyString(value) {
    return typeof value === 'string' && value.trim() !== '';
}
/**
 * 광고(유료 유입)로 귀속된 referral 인지 판정한다 — 대화 referral 의 첫 유입 보호 대상.
 *
 * `ctwaClid` · `sourceId` 중 하나가 있거나 `sourceType` 이 `ad`·`ads` 면 광고로 본다.
 * 서비스들이 광고를 가르는 판정의 합집합이다 — 어느 한 곳이라도 광고로 읽는 referral 은
 * 덮지 않아야, 그 서비스가 이미 그 값으로 보낸 이벤트·집계와 어긋나지 않는다.
 * 예: 랜딩 유입을 표시하려고 서비스가 직접 쓰는 `{ sourceId, sourceType: 'landing' }` 은
 * `ctwaClid` 가 없지만 광고다(덮으면 같은 리드로 Lead 이벤트가 두 번 나간다).
 *
 * 광고가 아닌 것: `{ numMedia }` 뿐인 것, `sourceId` 없는 게시물(`sourceType: 'post'`)·wa.me 링크(`sourceUrl` 만).
 * `sourceId` 가 있으면 `sourceType` 이 무엇이든 광고로 본다 — 일부 서비스가 `sourceId` 만으로
 * 광고를 판정하므로, 그런 referral 을 바꾸면 그 서비스의 귀속이 바뀐다(보수적으로 보호).
 */
function isAdReferral(referral) {
    if (!referral || typeof referral !== 'object')
        return false;
    const r = referral;
    if (nonEmptyString(r.ctwaClid) || nonEmptyString(r.sourceId))
        return true;
    const sourceType = typeof r.sourceType === 'string' ? r.sourceType.trim().toLowerCase() : '';
    return sourceType === 'ad' || sourceType === 'ads';
}
/**
 * 출처를 말해 주는 칸이 하나라도 있는 referral 인지 판정한다.
 * `numMedia` 는 광고가 아닌 메시지에도 `'0'` 으로 실려 오므로 출처 정보로 치지 않는다(MD-775).
 */
function hasReferralContent(referral) {
    if (!referral || typeof referral !== 'object')
        return false;
    return Object.entries(referral).some(([key, value]) => key !== 'numMedia' && value !== undefined && value !== null && value !== '');
}
/**
 * 인바운드 메시지의 referral 로 대화 referral 을 채울지(또는 바꿀지) 정한다.
 *
 * - 대화에 출처 정보가 있는 referral 이 없으면(비어 있거나 `{ numMedia }` 뿐) 채운다.
 * - 대화 referral 이 광고가 아니고 메시지 referral 이 광고면 바꾼다 — 광고가 아닌 것이
 *   먼저 자리를 잡아 뒤의 광고 클릭이 대화에 남지 않던 문제(MD-775).
 * - 광고 referral 끼리는 첫 유입을 유지한다(덮지 않는다).
 */
function shouldReplaceConversationReferral(existingReferral, messageReferral) {
    if (!hasReferralContent(messageReferral))
        return false;
    if (!hasReferralContent(existingReferral))
        return true;
    return !isAdReferral(existingReferral) && isAdReferral(messageReferral);
}
let WebhookService = WebhookService_1 = class WebhookService {
    options;
    conversationRepository;
    messageRepository;
    contactChannelRepository;
    whatsappAdapter;
    instagramAdapter;
    omnichannelGateway;
    conversationService;
    messageService;
    logger = new common_1.Logger(WebhookService_1.name);
    appUrl;
    metaWebhookVerifyToken;
    webhookChannelResolver;
    mediaUrlTransformer;
    constructor(options, conversationRepository, messageRepository, contactChannelRepository, whatsappAdapter, instagramAdapter, omnichannelGateway, conversationService, messageService) {
        this.options = options;
        this.conversationRepository = conversationRepository;
        this.messageRepository = messageRepository;
        this.contactChannelRepository = contactChannelRepository;
        this.whatsappAdapter = whatsappAdapter;
        this.instagramAdapter = instagramAdapter;
        this.omnichannelGateway = omnichannelGateway;
        this.conversationService = conversationService;
        this.messageService = messageService;
        this.appUrl = options?.appUrl ?? '';
        this.metaWebhookVerifyToken = options?.meta?.webhookVerifyToken ?? '';
        this.webhookChannelResolver = options?.webhookChannelResolver ?? null;
        this.mediaUrlTransformer = options?.mediaUrlTransformer ?? null;
        // Gateway 주입 확인 로그
        if (!this.omnichannelGateway) {
            this.logger.error('⚠️ OmnichannelGateway was not injected! Real-time updates will NOT work.');
        }
        else {
            this.logger.log('✅ OmnichannelGateway successfully injected');
        }
    }
    async handleTwilioWebhook(payload, preResolvedConfig) {
        this.logger.log('Processing Twilio webhook');
        const event = this.whatsappAdapter.parseWebhookPayload(payload);
        if (!event) {
            this.logger.warn('Could not parse Twilio webhook payload');
            return;
        }
        await this.processEvent(event, 'whatsapp', preResolvedConfig);
    }
    async handleMetaWebhook(payload) {
        this.logger.log('Processing Meta webhook');
        const metaPayload = payload;
        // Determine if this is Instagram or Messenger webhook
        if (metaPayload.object === 'instagram') {
            await this.handleInstagramWebhook(payload);
        }
        else {
            this.logger.warn(`Unsupported Meta webhook object type: ${metaPayload.object}`);
        }
    }
    async handleInstagramWebhook(payload) {
        this.logger.log('Processing Instagram webhook');
        const event = this.instagramAdapter.parseWebhookPayload(payload);
        if (!event) {
            this.logger.warn('Could not parse Instagram webhook payload');
            return;
        }
        await this.processEvent(event, 'instagram');
    }
    verifyMetaWebhook(verifyToken, challenge) {
        if (verifyToken === this.metaWebhookVerifyToken) {
            return challenge;
        }
        return null;
    }
    async processEvent(event, channel, preResolvedConfig) {
        switch (event.type) {
            case 'message':
                await this.handleMessageEvent(event, channel, preResolvedConfig);
                break;
            case 'status_update':
                await this.handleStatusUpdate(event);
                break;
            case 'conversation_created':
                await this.handleConversationCreated(event, channel);
                break;
            case 'reaction':
                await this.handleReactionEvent(event);
                break;
            default:
                this.logger.warn(`Unknown event type: ${String(event.type)}`);
        }
    }
    async handleMessageEvent(event, channel, preResolvedConfig) {
        if (!event.message)
            return;
        // 메시지 중복 체크를 conversation 생성 전에 수행 (불필요한 conversation 생성 방지)
        const existingMessage = await this.messageRepository.findByChannelMessageId(event.message.channelMessageId);
        if (existingMessage) {
            this.logger.log(`Message ${event.message.channelMessageId} already exists, skipping`);
            return;
        }
        // Resolve clinic/channel config from webhook identifier (멀티테넌트)
        let clinicId = null;
        let tenantContext = {};
        let channelConfigId = null;
        if (preResolvedConfig) {
            // 컨트롤러에서 서명 검증 시 이미 resolve된 config 사용 (중복 조회 방지)
            clinicId = preResolvedConfig.clinicId;
            tenantContext = preResolvedConfig.tenantContext ?? {};
            channelConfigId = preResolvedConfig.channelConfigId;
        }
        else if (this.webhookChannelResolver) {
            try {
                const resolverIdentifier = event.channelAccountId || event.contactIdentifier;
                const resolved = await this.webhookChannelResolver(channel, resolverIdentifier);
                if (resolved) {
                    clinicId = resolved.clinicId;
                    tenantContext = resolved.tenantContext ?? {};
                    channelConfigId = resolved.channelConfigId;
                }
            }
            catch (error) {
                this.logger.warn(`Failed to resolve channel config: ${error}`);
            }
        }
        // Find or create conversation
        // 1차: channelConfigId와 함께 조회 (병원별 대화 격리)
        let conversation = channelConfigId
            ? await this.conversationRepository.findByChannelConversationId(event.channelConversationId, channelConfigId)
            : null;
        // 2차: 못 찾으면 channelConfigId 없이 조회 (backfill 대상만)
        if (!conversation) {
            const fallback = await this.conversationRepository.findByChannelConversationId(event.channelConversationId);
            // channelConfigId가 없는 레거시 대화만 사용 (다른 클리닉 대화는 무시)
            if (fallback && !fallback.channelConfigId) {
                conversation = fallback;
            }
        }
        // 3차: contactIdentifier + channelConfigId로 조회 (outbound 대화 매칭)
        if (!conversation && channelConfigId && event.contactIdentifier && this.conversationRepository.findByContactIdentifier) {
            const matched = await this.conversationRepository.findByContactIdentifier(event.contactIdentifier, channelConfigId);
            if (matched) {
                conversation = matched;
                // channelConversationId를 Twilio 값으로 업데이트 (이후 1차에서 바로 매칭)
                await this.conversationRepository.update(conversation.id, {
                    channelConversationId: event.channelConversationId,
                });
                this.logger.log(`Matched outbound conversation ${conversation.id} by contactIdentifier, updated channelConversationId`);
            }
        }
        const isNewConversation = !conversation;
        // Resolve per-clinic credentials for API calls (e.g., fetchUserProfile)
        let resolvedCredentials;
        if (this.options?.channelCredentialsResolver && channelConfigId) {
            try {
                resolvedCredentials = await this.options.channelCredentialsResolver(channelConfigId);
            }
            catch (error) {
                this.logger.warn(`Failed to resolve credentials for channelConfigId ${channelConfigId}: ${error}`);
            }
        }
        // Use existing contactName; for Instagram, resolve username asynchronously after message is saved
        let contactName = event.contactName ?? null;
        // If no contactName from event, use previously resolved name from existing conversation
        if (!contactName && conversation?.contactName) {
            contactName = conversation.contactName;
        }
        if (!conversation) {
            conversation = await this.conversationRepository.create({
                channel,
                channelConversationId: event.channelConversationId,
                contactIdentifier: event.contactIdentifier,
                contactName,
                status: 'open',
                tags: [],
                assignedUserId: null,
                unreadCount: 0,
                lastMessageAt: null,
                lastMessagePreview: null,
                lastInboundAt: event.message.direction === 'inbound' ? event.message.timestamp : null,
                metadata: Object.keys(tenantContext).length > 0 ? { ...tenantContext } : null,
                clinicId,
                channelConfigId,
            });
            this.logger.log(`Created new conversation: ${conversation.id} (clinic: ${clinicId})`);
        }
        else if (conversation && !conversation.channelConfigId && channelConfigId) {
            // Backfill channelConfigId for conversations created before config resolution was available
            const backfillData = {
                channelConfigId,
                clinicId: clinicId ?? conversation.clinicId,
            };
            if (Object.keys(tenantContext).length > 0) {
                backfillData.metadata = { ...(conversation.metadata ?? {}), ...tenantContext };
            }
            await this.conversationRepository.update(conversation.id, backfillData);
            conversation.channelConfigId = channelConfigId;
            this.logger.log(`Backfilled channelConfigId=${channelConfigId} for conversation ${conversation.id}`);
        }
        // 이름은 대화 생성 시에만 넣었기 때문에, 한번 비어 있으면 계속 비어 있었다.
        // (WhatsApp ProfileName·Instagram username 둘 다 매 인바운드 웹훅에 실려 온다.)
        // 그래서 "아직 실명이 아닌" 대화는 다음 인바운드에서 채워 넣는다.
        //
        // 실명이 이미 있으면 절대 덮지 않는다 — 상대가 프로필명을 바꿔도 CS 가 알던 이름이
        // 흔들리면 안 되고, 수동으로 고쳐둔 이름을 되돌리는 사고도 막아야 한다.
        if (contactName && isPlaceholderContactName(conversation.contactName)) {
            await this.conversationRepository.update(conversation.id, { contactName });
            conversation.contactName = contactName;
            this.logger.log(`Filled contactName for conversation ${conversation.id} (${channel}): ${contactName}`);
        }
        // Create message (use resolved contactName for inbound messages)
        const senderName = event.message.direction === 'inbound' && contactName
            ? contactName
            : event.message.senderName ?? null;
        // Resolve reply-to context
        let replyToMessageId = null;
        let replyToPreview = null;
        if (event.message.replyToExternalId) {
            const replyTarget = await this.messageRepository.findByChannelMessageId(event.message.replyToExternalId);
            if (replyTarget) {
                replyToMessageId = replyTarget.id;
                replyToPreview = (replyTarget.contentText ?? '').substring(0, 100) || null;
            }
        }
        // Transform media URL (e.g., Twilio → S3). May also return parsed
        // metadata (e.g. vCard name/phone) to merge into the message record —
        // see mediaUrlTransformer's JSDoc for the string | {url, metadata} contract.
        let mediaUrl = event.message.contentMediaUrl ?? null;
        let transformedMetadata = null;
        if (mediaUrl && this.mediaUrlTransformer) {
            // preResolvedConfig 우선, 없으면 resolver에서 resolve한 정보로 구성
            const effectiveConfig = preResolvedConfig
                ?? (channelConfigId && clinicId
                    ? { channelConfigId, clinicId, tenantContext, ...resolvedCredentials }
                    : null);
            if (effectiveConfig) {
                try {
                    const result = await this.mediaUrlTransformer(mediaUrl, event.message.contentType ?? 'image', effectiveConfig);
                    if (typeof result === 'string') {
                        mediaUrl = result;
                    }
                    else {
                        mediaUrl = result.url;
                        transformedMetadata = result.metadata ?? null;
                    }
                }
                catch (error) {
                    this.logger.warn(`Media URL transform failed, storing null: ${error}`);
                    mediaUrl = null;
                }
            }
        }
        // 앞의 findByChannelMessageId 확인과 이 INSERT 사이에 같은 메시지가 저장될 수 있다
        // (Instagram 답장 저장과 그 echo 웹훅이 겹칠 때 — DEV-236). 이미 저장된 메시지이므로 건너뛴다.
        let message;
        try {
            message = await this.messageRepository.create({
                conversationId: conversation.id,
                channelMessageId: event.message.channelMessageId,
                direction: event.message.direction,
                senderName,
                senderUserId: null,
                contentType: event.message.contentType,
                contentText: event.message.contentText ?? null,
                contentMediaUrl: mediaUrl,
                replyToMessageId,
                replyToPreview,
                status: event.message.direction === 'inbound' ? 'delivered' : 'sent',
                metadata: (event.message.metadata || transformedMetadata)
                    ? { ...event.message.metadata, ...transformedMetadata }
                    : null,
                createdAt: event.message.timestamp,
            });
        }
        catch (error) {
            if ((0, unique_violation_1.isUniqueViolation)(error) &&
                (await this.messageRepository.findByChannelMessageId(event.message.channelMessageId))) {
                this.logger.warn(`Message ${event.message.channelMessageId} was saved concurrently (unique violation), skipping`);
                return;
            }
            throw error;
        }
        // Update conversation
        const newUnreadCount = event.message.direction === 'inbound'
            ? (conversation.unreadCount ?? 0) + 1
            : conversation.unreadCount ?? 0;
        const updateData = {
            lastMessageAt: event.message.timestamp,
            lastMessagePreview: event.message.contentText?.substring(0, 100) ?? '[미디어]',
            unreadCount: newUnreadCount,
        };
        if (event.message.direction === 'inbound') {
            updateData.lastInboundAt = event.message.timestamp;
            // Click-to-WhatsApp ad referral: copy first-touch from the message
            // metadata onto the conversation so downstream attribution (e.g. CAPI,
            // sheet exports) can read ad context per-conversation. No-op for messages
            // without a referral, so organic traffic is unaffected.
            const messageReferral = event.message.metadata?.referral;
            const existingReferral = conversation.metadata?.referral;
            if (shouldReplaceConversationReferral(existingReferral, messageReferral)) {
                updateData.metadata = {
                    ...(conversation.metadata ?? {}),
                    referral: messageReferral,
                };
            }
        }
        let updatedConversation = await this.conversationRepository.update(conversation.id, updateData);
        this.logger.log(`Message saved: ${event.message.channelMessageId} in conversation ${conversation.id}`);
        // Instagram: resolve username BEFORE WebSocket emit so CRM gets the display name on the first event
        if (channel === 'instagram' && event.contactIdentifier) {
            const needsUsernameResolution = !updatedConversation.contactName || /^\d+$/.test(updatedConversation.contactName);
            if (needsUsernameResolution) {
                try {
                    this.logger.log(`Resolving Instagram username for: ${event.contactIdentifier}`);
                    const profile = await this.instagramAdapter.fetchUserProfile(event.contactIdentifier, resolvedCredentials);
                    if (profile) {
                        const displayName = profile.username
                            ? `@${profile.username}`
                            : profile.name || null;
                        if (displayName) {
                            updatedConversation = await this.conversationRepository.update(updatedConversation.id, { contactName: displayName });
                            this.logger.log(`Resolved Instagram username: ${displayName}`);
                            // Fire-and-forget: save profile to contact_channel
                            this.saveInstagramContactProfile(event.contactIdentifier, displayName, profile.profile_picture_url ?? null);
                        }
                    }
                }
                catch (error) {
                    this.logger.warn(`Failed to resolve Instagram username for ${event.contactIdentifier}: ${error}`);
                    // Graceful degradation: proceed with numeric ID
                }
            }
        }
        // WebSocket으로 실시간 알림 전송 (Instagram인 경우 resolved name이 포함됨)
        this.logger.log(`🔔 Emitting WebSocket events for conversation ${updatedConversation.id}`);
        this.omnichannelGateway?.emitNewMessage(updatedConversation.id, message);
        this.omnichannelGateway?.emitConversationUpdate(updatedConversation);
        // 신규 인바운드 대화 콜백 (fire-and-forget)
        if (isNewConversation && event.message.direction === 'inbound' && this.options?.onNewInboundConversation) {
            Promise.resolve(this.options.onNewInboundConversation({
                conversation: updatedConversation,
                message,
                channel,
            })).catch((err) => {
                this.logger.warn(`onNewInboundConversation callback failed: ${err}`);
            });
        }
    }
    /**
     * Instagram 프로필을 contact_channel에 저장 (fire-and-forget)
     */
    saveInstagramContactProfile(contactIdentifier, displayName, profilePictureUrl) {
        if (!this.contactChannelRepository)
            return;
        (async () => {
            try {
                const existing = await this.contactChannelRepository.findByChannelIdentifier('instagram', contactIdentifier);
                if (existing) {
                    await this.contactChannelRepository.update(existing.id, {
                        channelDisplayName: displayName,
                        channelProfileUrl: profilePictureUrl ?? existing.channelProfileUrl,
                    });
                }
                else {
                    await this.contactChannelRepository.create({
                        channel: 'instagram',
                        channelIdentifier: contactIdentifier,
                        channelDisplayName: displayName,
                        channelProfileUrl: profilePictureUrl,
                        contactId: null,
                        metadata: null,
                        lastContactedAt: new Date(),
                    });
                }
            }
            catch (error) {
                this.logger.warn(`[Background] Failed to save Instagram profile for ${contactIdentifier}: ${error}`);
            }
        })();
    }
    async handleStatusUpdate(event) {
        if (!event.status)
            return;
        const { messageId, status, watermark, errorCode, errorMessage } = event.status;
        // Watermark-based bulk update (Instagram read receipts)
        if (watermark && this.messageRepository.findOutboundBeforeTimestamp) {
            const conversation = await this.conversationRepository.findByChannelConversationId(event.channelConversationId);
            if (!conversation) {
                this.logger.warn(`Watermark update: conversation not found for ${event.channelConversationId}`);
                return;
            }
            const messages = await this.messageRepository.findOutboundBeforeTimestamp(conversation.id, new Date(watermark));
            const toUpdate = messages.filter(m => m.status !== status);
            for (const msg of toUpdate) {
                await this.messageRepository.updateStatus(msg.channelMessageId, status);
                if (this.omnichannelGateway) {
                    this.omnichannelGateway.emitMessageStatusUpdate(conversation.id, msg.channelMessageId, status);
                }
            }
            this.logger.log(`Watermark read update: ${toUpdate.length} messages in conversation ${conversation.id}`);
            return;
        }
        // Standard single-message update (WhatsApp, Instagram delivery)
        if (!messageId)
            return;
        const errorMetadata = (errorCode || errorMessage)
            ? { errorCode, errorMessage }
            : undefined;
        await this.messageService.updateStatus(messageId, status, errorMetadata);
        this.logger.log(`Message status updated: ${messageId} -> ${status}${errorMetadata ? ` (error: ${errorCode} - ${errorMessage})` : ''}`);
        const message = await this.messageRepository.findByChannelMessageId(messageId);
        if (message && this.omnichannelGateway) {
            this.omnichannelGateway.emitMessageStatusUpdate(message.conversationId, messageId, status, errorMetadata);
            this.logger.log(`🔔 Broadcast message status update: ${messageId} -> ${status}`);
        }
    }
    async handleReactionEvent(event) {
        if (!event.reaction)
            return;
        const { targetMessageId, emoji, action } = event.reaction;
        // Find the target message by channelMessageId
        const message = await this.messageRepository.findByChannelMessageId(targetMessageId);
        if (!message) {
            this.logger.warn(`Reaction target message not found: ${targetMessageId}`);
            return;
        }
        // Find the conversation
        const conversation = await this.conversationRepository.findByChannelConversationId(event.channelConversationId);
        if (!conversation) {
            this.logger.warn(`Reaction: conversation not found for ${event.channelConversationId}`);
            return;
        }
        // Store reaction in message metadata
        const metadata = message.metadata ?? {};
        const reactions = metadata.reactions ?? [];
        if (action === 'react') {
            const alreadyExists = reactions.some(r => r.emoji === emoji && r.reactedBy === event.contactIdentifier);
            if (!alreadyExists) {
                reactions.push({ emoji, reactedBy: event.contactIdentifier });
            }
        }
        else {
            const idx = reactions.findIndex(r => r.emoji === emoji && r.reactedBy === event.contactIdentifier);
            if (idx >= 0) {
                reactions.splice(idx, 1);
            }
        }
        // Update message metadata with reactions
        if (this.messageRepository.updateMetadata) {
            await this.messageRepository.updateMetadata(message.id, { reactions });
        }
        // Emit real-time event
        if (this.omnichannelGateway) {
            this.omnichannelGateway.emitMessageReaction(conversation.id, {
                messageId: message.id,
                emoji,
                action,
                reactedBy: event.contactIdentifier,
            });
        }
        this.logger.log(`Reaction ${action}: ${emoji} on message ${message.id} in conversation ${conversation.id}`);
    }
    async handleConversationCreated(event, channel) {
        const existing = await this.conversationService.findByChannelConversationId(event.channelConversationId);
        if (!existing) {
            await this.conversationService.create({
                channel,
                channelConversationId: event.channelConversationId,
                contactIdentifier: event.contactIdentifier,
                status: 'open',
            });
            this.logger.log(`Created conversation from webhook: ${event.channelConversationId}`);
        }
    }
};
exports.WebhookService = WebhookService;
exports.WebhookService = WebhookService = WebhookService_1 = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, common_1.Optional)()),
    __param(0, (0, common_1.Inject)(interfaces_1.OMNICHANNEL_MODULE_OPTIONS)),
    __param(1, (0, common_1.Inject)(interfaces_1.CONVERSATION_REPOSITORY)),
    __param(2, (0, common_1.Inject)(interfaces_1.MESSAGE_REPOSITORY)),
    __param(3, (0, common_1.Optional)()),
    __param(3, (0, common_1.Inject)(interfaces_1.CONTACT_CHANNEL_REPOSITORY)),
    __metadata("design:paramtypes", [Object, Object, Object, Object, whatsapp_adapter_1.WhatsAppAdapter,
        instagram_adapter_1.InstagramAdapter,
        omnichannel_gateway_1.OmnichannelGateway,
        conversation_service_1.ConversationService,
        message_service_1.MessageService])
], WebhookService);
//# sourceMappingURL=webhook.service.js.map