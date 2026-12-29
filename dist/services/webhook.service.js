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
exports.WebhookService = exports.DEFAULT_QUARANTINE_AFTER_MS = exports.INBOUND_QUARANTINE_LOG_MARKER = exports.INBOUND_HOOK_METADATA_KEY = void 0;
exports.isPlaceholderContactName = isPlaceholderContactName;
exports.isAdReferral = isAdReferral;
exports.shouldReplaceConversationReferral = shouldReplaceConversationReferral;
exports.isStatusRegression = isStatusRegression;
const common_1 = require("@nestjs/common");
const whatsapp_adapter_1 = require("../adapters/whatsapp.adapter");
const instagram_adapter_1 = require("../adapters/instagram.adapter");
const whatsapp_cloud_adapter_1 = require("../adapters/whatsapp-cloud.adapter");
const omnichannel_gateway_1 = require("../gateways/omnichannel.gateway");
const conversation_service_1 = require("./conversation.service");
const message_service_1 = require("./message.service");
const interfaces_1 = require("../interfaces");
const unique_violation_1 = require("./unique-violation");
const redact_1 = require("../utils/redact");
const whatsapp_error_codes_1 = require("../providers/whatsapp-error-codes");
/**
 * 수신 훅 진행 표시(AXRND-501) — 메시지 metadata 의 키. 저장할 때 `pending`, 훅이 끝나면 `done`.
 * 재전송으로 이미 저장된 메시지가 다시 오면 `pending` 일 때만 훅을 다시 부른다. 이 표시가 없는 메시지
 * (훅을 등록하기 전에 저장된 것)는 다시 부르지 않는다.
 */
exports.INBOUND_HOOK_METADATA_KEY = 'omnichannelInboundHook';
/**
 * 수신 격리 로그의 고정 표식(AXRND-188 3차 ③). 호스트 CloudWatch 메트릭 필터가 이 문자열로 격리 건수를 센다 —
 * 바꾸면 필터가 조용히 죽는다.
 */
exports.INBOUND_QUARANTINE_LOG_MARKER = 'inbound_event_quarantined';
/** 격리 기준 나이 기본값. Instagram 은 실패 1시간이면 구독이 해제되므로 훨씬 짧다. */
exports.DEFAULT_QUARANTINE_AFTER_MS = {
    whatsapp_cloud: 60 * 60 * 1000,
    instagram: 10 * 60 * 1000,
};
/** 공급사 메시지 id(메시지 · 상태 · 반응 대상). */
function externalIdOf(event) {
    return (event.message?.channelMessageId ?? event.status?.messageId ?? event.reaction?.targetMessageId ?? null);
}
/** 로그에 싣는 id 끝자리 — wamid 는 base64 로 고객 번호를 담고 있어 전체를 남기지 않는다. */
function tailOf(id) {
    if (!id)
        return '(id 없음)';
    return id.length > 8 ? `…${id.slice(-8)}` : id;
}
/** 훅이 실패했을 때 웹훅을 실패로 끝내면 공급사가 다시 보내 주는 경로인가(Cloud API · Instagram). */
function redeliversOnFailure(channel, provider) {
    return channel === 'instagram' || provider === 'meta_cloud';
}
function stringOrNull(value) {
    return typeof value === 'string' && value.length > 0 ? value : null;
}
/** 호스트 훅이 던진 오류를 로그에 실을 문자열로 — 번호처럼 보이는 숫자열은 가린다. */
function errorText(error) {
    return (0, redact_1.redactDigits)(error instanceof Error ? error.message : String(error));
}
/** 훅 이벤트의 본문 · 버튼 칸 — 저장된 메시지에서 꺼낸다(처음 부를 때와 다시 부를 때가 같다). */
function hookMessageFields(message) {
    const metadata = (message.metadata ?? {});
    return {
        text: stringOrNull(message.contentText),
        buttonPayload: stringOrNull(metadata.buttonPayload),
        buttonText: stringOrNull(metadata.buttonText),
    };
}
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
/**
 * 수신 미디어를 받을 번호 설정. 수신 채널 조회(`webhookChannelResolver`) 값을 먼저, 빈 칸은 발송용
 * `channelCredentialsResolver` 값으로 채운다 — 호스트가 토큰을 한쪽에만 넣어도 미디어가 막히지 않게.
 * (둘 다 비면 어댑터가 모듈 기본값을 쓴다.)
 */
function mergeCloudConfig(inbound, send) {
    if (!inbound && !send)
        return undefined;
    return {
        accessToken: inbound?.accessToken || send?.accessToken,
        phoneNumberId: inbound?.phoneNumberId || send?.phoneNumberId,
        messagingAccountId: inbound?.messagingAccountId || send?.messagingAccountId,
        graphApiVersion: inbound?.graphApiVersion || send?.graphApiVersion,
    };
}
/** `next` 가 `current` 보다 앞서지 않는가. 현재 값이 없거나 읽을 수 없으면 true. */
function isNotOlder(next, current) {
    if (!current)
        return true;
    const currentMs = new Date(current).getTime();
    return Number.isNaN(currentMs) || next.getTime() >= currentMs;
}
const STATUS_RANK = {
    pending: 0,
    sent: 1,
    delivered: 2,
    read: 3,
};
/**
 * 늦게 도착한 상태 콜백이 앞선 상태를 덮는지 판정한다.
 *
 * 상태 콜백은 순서가 바뀌어 올 수 있다(Cloud API 는 메시지당 최대 3개 — sent · delivered · read).
 * 덮으면 '읽음'이던 메시지가 '전달'로 돌아간다.
 *
 * - `failed` 는 `read` 위에만 못 덮는다(읽힌 메시지의 실패는 사실이 아니다).
 * - `failed` 뒤의 `pending` · `sent` 는 역행이다. 뒤의 `delivered` · `read` 는 실제로 닿았다는 뜻이라 받는다.
 * - 같은 상태가 다시 오는 것은 역행이 아니다(오류 정보 갱신을 막지 않는다).
 * - 모르는 현재 상태는 막지 않는다.
 */
function isStatusRegression(current, next) {
    if (!current || current === next)
        return false;
    if (next === 'failed')
        return current === 'read';
    if (current === 'failed')
        return (STATUS_RANK[next] ?? 0) <= STATUS_RANK.sent;
    const currentRank = STATUS_RANK[current];
    const nextRank = STATUS_RANK[next];
    if (currentRank === undefined || nextRank === undefined)
        return false;
    return nextRank < currentRank;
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
    whatsappCloudAdapter;
    logger = new common_1.Logger(WebhookService_1.name);
    appUrl;
    metaWebhookVerifyToken;
    webhookChannelResolver;
    mediaUrlTransformer;
    constructor(options, conversationRepository, messageRepository, contactChannelRepository, whatsappAdapter, instagramAdapter, omnichannelGateway, conversationService, messageService, whatsappCloudAdapter) {
        this.options = options;
        this.conversationRepository = conversationRepository;
        this.messageRepository = messageRepository;
        this.contactChannelRepository = contactChannelRepository;
        this.whatsappAdapter = whatsappAdapter;
        this.instagramAdapter = instagramAdapter;
        this.omnichannelGateway = omnichannelGateway;
        this.conversationService = conversationService;
        this.messageService = messageService;
        this.whatsappCloudAdapter = whatsappCloudAdapter;
        this.appUrl = options?.appUrl ?? '';
        this.metaWebhookVerifyToken = options?.meta?.webhookVerifyToken ?? '';
        this.webhookChannelResolver = options?.webhookChannelResolver ?? null;
        this.mediaUrlTransformer = options?.mediaUrlTransformer ?? null;
        if (options?.onInboundMessage && !messageRepository.updateMetadata) {
            this.logger.warn('onInboundMessage 가 등록됐지만 IMessageRepository.updateMetadata 가 없다 — 훅이 실패해도 재전송 때 다시 부르지 않는다');
        }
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
        await this.processEvent(event, 'whatsapp', preResolvedConfig, 'twilio');
    }
    /**
     * WhatsApp Cloud API 웹훅 — 서명은 컨트롤러가 이미 검증했다(AXRND-188).
     *
     * 한 요청의 이벤트를 **순서대로** 처리한다. 같은 고객의 메시지 둘이 동시에 처리되면 대화가 두 개
     * 생길 수 있다. 한 이벤트가 실패해도 나머지는 계속 처리하고, 끝에 실패를 올린다 — 컨트롤러가 500 을 주고
     * Meta 가 요청 전체를 다시 보낸다(최대 7일). 이미 저장된 메시지는 메시지 id 로 건너뛰므로 다시 받아도 안전하다.
     * 오래된 이벤트의 실패는 `inboundQuarantine` 이 있으면 격리하고 200 으로 끝낸다(3차 ③).
     */
    async handleWhatsAppCloudWebhook(payload) {
        await this.processWhatsAppCloud(payload, true);
    }
    /**
     * 격리한 이벤트를 다시 처리한다(AXRND-188 3차 ③). 원인을 고친 배포 뒤 호스트가 부른다.
     * 다시 실패하면 격리하지 않고 **던진다** — 호스트는 격리 행을 남겨 둔다. 이미 처리된 메시지는 메시지 id 로
     * 건너뛰므로(수신 훅이 실패했던 메시지는 훅만 다시 부른다) 같은 행을 두 번 되살려도 안전하다.
     */
    async replayQuarantinedEvent(item) {
        if (item.source === 'whatsapp_cloud')
            return this.processWhatsAppCloud(item.payload, false);
        if (item.source === 'instagram')
            return this.processInstagram(item.payload, false);
        throw new Error(`모르는 격리 출처: ${String(item.source)}`);
    }
    async processWhatsAppCloud(payload, quarantine) {
        if (!this.whatsappCloudAdapter) {
            throw new Error('WhatsAppCloudAdapter 가 등록되지 않았다');
        }
        const { events, templateEvents, userPreferenceEvents, skipped } = this.whatsappCloudAdapter.parseWebhookEvents(payload);
        if (skipped.length > 0) {
            const counts = new Map();
            for (const item of skipped) {
                // 키 이름만 싣는다(값 없음) — 모양을 모르는 항목을 다음에 다루기 위해서다.
                const keys = item.keys && item.keys.length > 0 ? `keys=${item.keys.join('|')}` : undefined;
                const key = [item.reason, item.field, item.messageType, keys].filter(Boolean).join(' / ');
                counts.set(key, (counts.get(key) ?? 0) + 1);
            }
            this.logger.warn(`WhatsApp Cloud 웹훅에서 건너뛴 항목: ${[...counts].map(([k, n]) => `${k} ×${n}`).join(', ')}`);
        }
        const units = events.map(({ event, occurredAt, source }) => ({
            kind: event.type,
            externalId: externalIdOf(event),
            label: `${event.type} ${tailOf(externalIdOf(event))}`,
            occurredAt,
            source,
            run: () => this.processEvent(event, 'whatsapp', undefined, 'meta_cloud'),
        }));
        units.push(...this.templateUnits(templateEvents));
        units.push(...this.userPreferenceUnits(userPreferenceEvents));
        await this.runIsolated('whatsapp_cloud', units, quarantine);
    }
    /**
     * 템플릿 상태 · 카테고리 · 품질 웹훅 → 호스트 `onTemplateEvent`(AXRND-188 3차 ②).
     *
     * 실패는 다른 이벤트와 같다 — 500 → Meta 재전송(같은 요청의 메시지는 메시지 id 로 건너뛰고 훅만 다시
     * 불린다, 호스트는 멱등), 오래됐으면 격리.
     */
    templateUnits(templateEvents) {
        if (templateEvents.length === 0)
            return [];
        const hook = this.options?.onTemplateEvent;
        if (!hook) {
            this.logger.warn(`템플릿 웹훅 ${templateEvents.length}건을 받았지만 onTemplateEvent 가 없다 — 건너뛴다(앱 구독에서 템플릿 field 를 빼거나 훅을 등록한다)`);
            return [];
        }
        return templateEvents.map(({ event, source }) => {
            const label = `template ${event.type} ${event.templateName}/${event.language || '?'} (account ${event.messagingAccountId})`;
            return {
                kind: 'template',
                externalId: event.templateId,
                label,
                occurredAt: event.occurredAt,
                source,
                run: async () => {
                    if (event.templateId === null) {
                        this.logger.warn(`템플릿 웹훅 ${label}: 템플릿 id 를 믿을 수 없어 이름 · 언어로만 넘긴다`);
                    }
                    await hook(event);
                },
            };
        });
    }
    /**
     * 마케팅 수신 설정 웹훅(`user_preferences`) → 호스트 `onUserPreference`(AXRND-190). 실패 · 격리는 템플릿
     * 웹훅과 같다. 로그 라벨에 고객 번호를 싣지 않는다.
     */
    userPreferenceUnits(userPreferenceEvents) {
        if (userPreferenceEvents.length === 0)
            return [];
        const hook = this.options?.onUserPreference;
        if (!hook) {
            this.logger.warn(`마케팅 수신 설정 웹훅 ${userPreferenceEvents.length}건을 받았지만 onUserPreference 가 없다 — 건너뛴다(앱 구독에서 user_preferences 를 빼거나 훅을 등록한다)`);
            return [];
        }
        return userPreferenceEvents.map(({ event, source }) => ({
            kind: 'user_preference',
            externalId: null,
            label: `user_preference ${event.preference} (account ${event.messagingAccountId})`,
            occurredAt: event.occurredAt,
            source,
            run: async () => {
                await hook(event);
            },
        }));
    }
    /**
     * 이벤트를 하나씩 처리한다. 하나가 실패해도 나머지는 계속하고, 끝에 첫 실패를 올린다(컨트롤러 → 500 →
     * 재전송). 실패한 이벤트가 충분히 오래됐고 `inboundQuarantine` 이 있으면 그 이벤트만 격리하고 실패로
     * 세지 않는다(3차 ③). 형제가 이미 처리됐어도 재전송은 안전하다 — 메시지 id 로 건너뛴다.
     */
    async runIsolated(source, units, quarantine) {
        let failed = false;
        let firstFailure;
        for (const unit of units) {
            try {
                await unit.run();
            }
            catch (error) {
                if (quarantine && (await this.quarantine(source, unit, error)))
                    continue;
                this.logger.error(`${source} 웹훅 이벤트 처리 실패 — ${unit.label}: ${errorText(error)}${quarantine ? ' (실패 응답으로 재전송을 기다린다)' : ''}`);
                if (!failed) {
                    failed = true;
                    firstFailure = error;
                }
            }
        }
        if (failed)
            throw firstFailure;
    }
    /** 격리했으면 true. 격리 설정이 없거나, 아직 젊거나, 시각을 모르거나, 저장이 실패하면 false(→ 재전송). */
    async quarantine(source, unit, error) {
        const config = this.options?.inboundQuarantine;
        if (!config || !unit.occurredAt)
            return false;
        const afterMs = source === 'instagram'
            ? (config.afterMs?.instagram ?? exports.DEFAULT_QUARANTINE_AFTER_MS.instagram)
            : (config.afterMs?.whatsappCloud ?? exports.DEFAULT_QUARANTINE_AFTER_MS.whatsapp_cloud);
        const now = new Date();
        const ageMs = now.getTime() - unit.occurredAt.getTime();
        if (ageMs < afterMs)
            return false;
        const reason = errorText(error);
        try {
            await config.store({
                source,
                kind: unit.kind,
                externalId: unit.externalId,
                occurredAt: unit.occurredAt,
                quarantinedAt: now,
                ageMs,
                error: reason,
                payload: unit.source,
            });
        }
        catch (storeError) {
            this.logger.error(`${source} 이벤트 격리 저장 실패 — ${unit.label}: ${errorText(storeError)} (실패 응답으로 재전송을 기다린다)`);
            return false;
        }
        // 알람용 고정 표식 — 호스트 로그 메트릭 필터가 이 문자열로 센다. 바꾸면 필터도 같이 바꾼다.
        this.logger.error(`${exports.INBOUND_QUARANTINE_LOG_MARKER} source=${source} kind=${unit.kind} id=${tailOf(unit.externalId)} ageMin=${Math.floor(ageMs / 60000)} — ` +
            `${Math.round(afterMs / 60000)}분이 지나도 처리에 실패해 격리하고 200 으로 끝냈다. 원인을 고친 뒤 replayQuarantinedEvent 로 되살린다: ${reason}`);
        return true;
    }
    async handleMetaWebhook(payload) {
        this.logger.log('Processing Meta webhook');
        const metaPayload = payload;
        // Determine if this is Instagram or Messenger webhook
        if (metaPayload.object === 'instagram') {
            await this.handleInstagramWebhook(payload);
        }
        else if (metaPayload.object === 'whatsapp_business_account') {
            // 이 경로의 서명 검증은 호스트 미들웨어 몫이라 서비스마다 다르다. WhatsApp 은 패키지가 서명을
            // 직접 검증하는 전용 경로로만 받는다.
            this.logger.warn('WhatsApp Cloud API 웹훅이 /webhooks/meta 로 왔다 — 처리하지 않는다. 앱 구독 콜백을 /webhooks/whatsapp-cloud 로 바꾼다');
        }
        else {
            this.logger.warn(`Unsupported Meta webhook object type: ${metaPayload.object}`);
        }
    }
    async handleInstagramWebhook(payload) {
        await this.processInstagram(payload, true);
    }
    /**
     * Instagram 웹훅 — 한 요청에 이벤트가 여럿 묶여 올 수 있다(Graph 웹훅 문서: 최대 1,000건, 묶음은 보장되지
     * 않음). 예전에는 첫 이벤트만 처리하고 200 을 줘서 나머지가 사라졌다. 이제 전부 순서대로 처리하고 실패는
     * Cloud 와 같이 다룬다(3차 ③). Instagram 은 실패가 1시간 이어지면 구독이 해제되므로 격리 기본값이 짧다.
     */
    async processInstagram(payload, quarantine) {
        this.logger.log('Processing Instagram webhook');
        const { events } = this.instagramAdapter.parseWebhookEvents(payload);
        if (events.length === 0) {
            this.logger.warn('Could not parse Instagram webhook payload');
            return;
        }
        const units = events.map(({ event, occurredAt, source }) => ({
            kind: event.type,
            externalId: externalIdOf(event),
            label: `${event.type} ${tailOf(externalIdOf(event))}`,
            occurredAt,
            source,
            run: () => this.processEvent(event, 'instagram'),
        }));
        await this.runIsolated('instagram', units, quarantine);
    }
    verifyMetaWebhook(verifyToken, challenge) {
        if (verifyToken === this.metaWebhookVerifyToken) {
            return challenge;
        }
        return null;
    }
    async processEvent(event, channel, preResolvedConfig, inboundProvider) {
        switch (event.type) {
            case 'message':
                await this.handleMessageEvent(event, channel, preResolvedConfig, inboundProvider);
                break;
            case 'status_update':
                await this.handleStatusUpdate(event, channel, inboundProvider);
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
    async handleMessageEvent(event, channel, preResolvedConfig, inboundProvider) {
        if (!event.message)
            return;
        // 메시지 중복 체크를 conversation 생성 전에 수행 (불필요한 conversation 생성 방지)
        const existingMessage = await this.messageRepository.findByChannelMessageId(event.message.channelMessageId);
        if (existingMessage) {
            if (this.isInboundHookPending(existingMessage)) {
                // 앞선 시도에서 저장은 됐지만 수신 훅이 실패했다(AXRND-501) — 저장은 건너뛰고 훅만 다시 부른다.
                await this.retryInboundHook(existingMessage, event, channel, preResolvedConfig, inboundProvider);
                return;
            }
            this.logger.log(`Message ${(0, redact_1.maskMessageId)(event.message.channelMessageId)} already exists, skipping`);
            return;
        }
        // Resolve clinic/channel config from webhook identifier (멀티테넌트)
        const { resolvedConfig, clinicId, tenantContext, channelConfigId } = await this.resolveInboundChannel(event, channel, preResolvedConfig, inboundProvider);
        // 병행 기간 중복 막기(AXRND-188): 라우팅이 꺼진 번호는 Twilio 와 Cloud API 앱이 같은
        // 메시지를 둘 다 받는다. 번호에 설정된 공급사 경로로 온 것만 저장한다.
        if (channel === 'whatsapp' && inboundProvider) {
            const configuredProvider = resolvedConfig?.whatsappProvider ?? 'twilio';
            if (configuredProvider !== inboundProvider) {
                this.logger.log(`Skip ${inboundProvider} inbound ${(0, redact_1.maskMessageId)(event.message.channelMessageId)}: channel ${channelConfigId ?? '-'} uses ${configuredProvider}`);
                return;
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
                this.logger.warn(`Failed to resolve credentials for channelConfigId ${channelConfigId}: ${errorText(error)}`);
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
            this.logger.log(`Filled contactName for conversation ${conversation.id} (${channel})`);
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
                    this.logger.warn(`Media URL transform failed, storing null: ${errorText(error)}`);
                    mediaUrl = null;
                }
            }
        }
        // URL 대신 id 로 온 미디어(Cloud API): 패키지가 내려받고 호스트가 올린다.
        if (event.message.mediaRef && !mediaUrl) {
            const stored = await this.storeInboundMedia(event.message, resolvedConfig, {
                ...resolvedCredentials,
                whatsappCloud: mergeCloudConfig(resolvedConfig?.whatsappCloud, resolvedCredentials?.whatsappCloud),
            });
            mediaUrl = stored.url;
            transformedMetadata = { ...transformedMetadata, ...stored.metadata };
        }
        // 수신 훅을 부를 메시지는 저장할 때 `pending` 을 남긴다 — 훅이 실패해 재전송이 오면 이 표시로 훅만 다시
        // 부른다. updateMetadata 가 없으면 `done` 으로 바꿀 수 없으므로 표시하지 않는다(다시 부르지 않는다).
        const tracksInboundHook = event.message.direction === 'inbound' &&
            !!this.options?.onInboundMessage &&
            !!this.messageRepository.updateMetadata;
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
                metadata: (event.message.metadata || transformedMetadata || tracksInboundHook)
                    ? {
                        ...event.message.metadata,
                        ...transformedMetadata,
                        ...(tracksInboundHook ? { [exports.INBOUND_HOOK_METADATA_KEY]: 'pending' } : {}),
                    }
                    : null,
                createdAt: event.message.timestamp,
            });
        }
        catch (error) {
            if ((0, unique_violation_1.isUniqueViolation)(error) &&
                (await this.messageRepository.findByChannelMessageId(event.message.channelMessageId))) {
                this.logger.warn(`Message ${(0, redact_1.maskMessageId)(event.message.channelMessageId)} was saved concurrently (unique violation), skipping`);
                return;
            }
            throw error;
        }
        // Update conversation
        const newUnreadCount = event.message.direction === 'inbound'
            ? (conversation.unreadCount ?? 0) + 1
            : conversation.unreadCount ?? 0;
        // Cloud · Instagram 의 timestamp 는 고객이 보낸 시각이라, 실패 뒤 재전송으로 늦게 온 메시지가 더 새
        // 메시지보다 뒤에 처리될 수 있다. 더 새로울 때만 최신 시각 · 미리보기를 바꾼다(Twilio 는 수신 시각이라
        // 늘 새롭다).
        const updateData = { unreadCount: newUnreadCount };
        if (isNotOlder(event.message.timestamp, conversation.lastMessageAt)) {
            updateData.lastMessageAt = event.message.timestamp;
            updateData.lastMessagePreview = event.message.contentText?.substring(0, 100) ?? '[미디어]';
        }
        if (event.message.direction === 'inbound') {
            if (isNotOlder(event.message.timestamp, conversation.lastInboundAt)) {
                updateData.lastInboundAt = event.message.timestamp;
            }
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
        this.logger.log(`Message saved: ${(0, redact_1.maskMessageId)(event.message.channelMessageId)} in conversation ${conversation.id}`);
        // Instagram: resolve username BEFORE WebSocket emit so CRM gets the display name on the first event
        if (channel === 'instagram' && event.contactIdentifier) {
            const needsUsernameResolution = !updatedConversation.contactName || /^\d+$/.test(updatedConversation.contactName);
            if (needsUsernameResolution) {
                try {
                    this.logger.log(`Resolving Instagram username for: ${(0, redact_1.maskIdentifier)(event.contactIdentifier)}`);
                    const profile = await this.instagramAdapter.fetchUserProfile(event.contactIdentifier, resolvedCredentials);
                    if (profile) {
                        const displayName = profile.username
                            ? `@${profile.username}`
                            : profile.name || null;
                        if (displayName) {
                            updatedConversation = await this.conversationRepository.update(updatedConversation.id, { contactName: displayName });
                            this.logger.log(`Resolved Instagram username for conversation ${updatedConversation.id}`);
                            // Fire-and-forget: save profile to contact_channel
                            this.saveInstagramContactProfile(event.contactIdentifier, displayName, profile.profile_picture_url ?? null);
                        }
                    }
                }
                catch (error) {
                    this.logger.warn(`Failed to resolve Instagram username for ${(0, redact_1.maskIdentifier)(event.contactIdentifier)}: ${errorText(error)}`);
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
                this.logger.warn(`onNewInboundConversation callback failed: ${errorText(err)}`);
            });
        }
        if (event.message.direction === 'inbound') {
            await this.runInboundHook({
                channel,
                provider: channel === 'whatsapp' ? (inboundProvider ?? 'twilio') : null,
                channelConfigId,
                clinicId,
                tenantContext,
                businessIdentifier: event.channelAccountId ?? null,
                contactIdentifier: event.contactIdentifier,
                ...hookMessageFields(message),
                message,
                conversation: updatedConversation,
                isNewConversation,
                isRetry: false,
            }, tracksInboundHook, inboundProvider);
        }
    }
    /**
     * 웹훅 식별자로 채널 설정을 찾는다(멀티테넌트). 컨트롤러가 서명 검증 때 이미 찾았으면 그것을 쓴다.
     */
    async resolveInboundChannel(event, channel, preResolvedConfig, inboundProvider) {
        let resolvedConfig = preResolvedConfig ?? null;
        if (!resolvedConfig && this.webhookChannelResolver) {
            try {
                const resolverIdentifier = event.channelAccountId || event.contactIdentifier;
                resolvedConfig = await this.webhookChannelResolver(channel, resolverIdentifier);
            }
            catch (error) {
                // Cloud API 수신은 채널을 모르면 공급사를 판정할 수 없어 건너뛰게 된다. 200 을 주면 Meta 가 다시
                // 보내지 않아 메시지가 사라지므로, 던져서 500 → 재전송을 탄다. Twilio 경로는 지금처럼 진행한다.
                if (inboundProvider === 'meta_cloud')
                    throw error;
                this.logger.warn(`Failed to resolve channel config: ${errorText(error)}`);
            }
        }
        return {
            resolvedConfig,
            clinicId: resolvedConfig?.clinicId ?? null,
            tenantContext: resolvedConfig?.tenantContext ?? {},
            channelConfigId: resolvedConfig?.channelConfigId ?? null,
        };
    }
    isInboundHookPending(message) {
        return (!!this.options?.onInboundMessage &&
            message.direction === 'inbound' &&
            message.metadata?.[exports.INBOUND_HOOK_METADATA_KEY] === 'pending');
    }
    /** 저장은 됐지만 수신 훅이 실패했던 메시지 — 재전송이 왔을 때 훅만 다시 부른다(AXRND-501). */
    async retryInboundHook(message, event, channel, preResolvedConfig, inboundProvider) {
        const conversation = await this.conversationRepository.findOne(message.conversationId);
        if (!conversation) {
            this.logger.warn(`Inbound hook retry skipped for ${(0, redact_1.maskMessageId)(message.channelMessageId)}: conversation ${message.conversationId} not found`);
            return;
        }
        const resolved = await this.resolveInboundChannel(event, channel, preResolvedConfig, inboundProvider);
        this.logger.log(`Retrying inbound hook for ${(0, redact_1.maskMessageId)(message.channelMessageId)}`);
        await this.runInboundHook({
            channel,
            provider: channel === 'whatsapp' ? (inboundProvider ?? 'twilio') : null,
            channelConfigId: resolved.channelConfigId ?? conversation.channelConfigId ?? null,
            clinicId: resolved.clinicId ?? conversation.clinicId ?? null,
            tenantContext: resolved.tenantContext,
            businessIdentifier: event.channelAccountId ?? null,
            contactIdentifier: event.contactIdentifier,
            ...hookMessageFields(message),
            message,
            conversation,
            isNewConversation: false,
            isRetry: true,
        }, true, inboundProvider);
    }
    /**
     * 수신 훅을 부르고, 끝나면 진행 표시를 `done` 으로 바꾼다. 실패하면 재전송해 주는 경로(Cloud API ·
     * Instagram)는 던져서 웹훅을 500 으로 끝내고, Twilio 경로는 로그만 남긴다(다시 오지 않는다).
     */
    async runInboundHook(hookEvent, tracked, inboundProvider) {
        const hook = this.options?.onInboundMessage;
        if (!hook)
            return;
        const messageId = hookEvent.message.channelMessageId;
        try {
            await hook(hookEvent);
            if (tracked && this.messageRepository.updateMetadata) {
                await this.messageRepository.updateMetadata(hookEvent.message.id, {
                    [exports.INBOUND_HOOK_METADATA_KEY]: 'done',
                });
            }
        }
        catch (error) {
            if (redeliversOnFailure(hookEvent.channel, inboundProvider)) {
                this.logger.error(`Inbound hook failed for ${(0, redact_1.maskMessageId)(messageId)} — 실패 응답으로 재전송을 기다린다: ${errorText(error)}`);
                throw error;
            }
            this.logger.error(`Inbound hook failed for ${(0, redact_1.maskMessageId)(messageId)} (재전송 없음): ${errorText(error)}`);
        }
    }
    /**
     * id 로 온 수신 미디어를 내려받아 호스트 `mediaUploader` 로 올린다(Cloud API).
     *
     * 실패해도 던지지 않는다 — 메시지는 미디어 URL 없이 저장하고 `metadata.mediaId` 를 남긴다(Twilio 경로의
     * 변환 실패와 같은 처리). 던지면 Meta 가 요청 전체를 7일간 다시 보내고, 미디어가 지워진 경우 메시지가
     * 끝내 저장되지 않는다.
     */
    async storeInboundMedia(message, config, credentials) {
        const ref = message.mediaRef;
        if (!ref)
            return { url: null, metadata: {} };
        const uploader = this.options?.mediaUploader;
        if (!uploader || !this.whatsappCloudAdapter) {
            this.logger.warn(`mediaUploader 가 없어 미디어 ${ref.id} 를 저장하지 않는다(metadata.mediaId 만 남김)`);
            return { url: null, metadata: {} };
        }
        const downloaded = await this.whatsappCloudAdapter.downloadMedia(ref, credentials);
        if (!downloaded) {
            this.logger.warn(`미디어 ${ref.id} 다운로드 실패 — URL 없이 저장`);
            return { url: null, metadata: { mediaDownloadFailed: true } };
        }
        const fileName = (0, redact_1.safeFileName)(ref.fileName);
        try {
            const result = await uploader({
                data: downloaded.data,
                mimeType: downloaded.mimeType,
                ...(fileName ? { fileName } : {}),
                contentType: message.contentType,
                channelMessageId: message.channelMessageId,
            }, config);
            return typeof result === 'string'
                ? { url: result, metadata: {} }
                : { url: result.url, metadata: result.metadata ?? {} };
        }
        catch (error) {
            this.logger.warn(`미디어 ${ref.id} 업로드 실패 — URL 없이 저장: ${errorText(error)}`);
            return { url: null, metadata: { mediaUploadFailed: true } };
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
                this.logger.warn(`[Background] Failed to save Instagram profile for ${(0, redact_1.maskIdentifier)(contactIdentifier)}: ${errorText(error)}`);
            }
        })();
    }
    async handleStatusUpdate(event, channel, inboundProvider) {
        if (!event.status)
            return;
        const { messageId, status, watermark, errorCode, errorMessage, bizOpaqueCallbackData } = event.status;
        // Watermark-based bulk update (Instagram read receipts)
        if (watermark && this.messageRepository.findOutboundBeforeTimestamp) {
            const conversation = await this.conversationRepository.findByChannelConversationId(event.channelConversationId);
            if (!conversation) {
                this.logger.warn(`Watermark update: conversation not found for ${(0, redact_1.maskIdentifier)(event.channelConversationId)}`);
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
        // 이미 하던 조회를 갱신 앞으로 옮겨 역행 판정에 쓴다(조회 수는 그대로다). 조회가 실패해도 갱신은
        // 한다 — 예전엔 갱신 뒤에 조회했으므로, 여기서 던지면 예전엔 저장되던 상태가 사라진다(Twilio 경로는
        // 실패해도 200 이라 다시 오지 않는다). 역행 판정 · 화면 알림만 건너뛴다.
        let message = null;
        try {
            message = await this.messageRepository.findByChannelMessageId(messageId);
        }
        catch (error) {
            this.logger.warn(`Status lookup failed for ${(0, redact_1.maskMessageId)(messageId)}, updating without order check: ${errorText(error)}`);
        }
        if (message && isStatusRegression(message.status, status)) {
            this.logger.log(`Skip out-of-order status for ${(0, redact_1.maskMessageId)(messageId)}: ${message.status} -> ${status}`);
            return;
        }
        await this.messageService.updateStatus(messageId, status, errorMetadata);
        this.logger.log(`Message status updated: ${(0, redact_1.maskMessageId)(messageId)} -> ${status}${errorMetadata ? ` (error: ${errorCode} - ${(0, redact_1.redactDigits)(errorMessage ?? '')})` : ''}`);
        if (message && this.omnichannelGateway) {
            this.omnichannelGateway.emitMessageStatusUpdate(message.conversationId, messageId, status, errorMetadata);
            this.logger.log(`🔔 Broadcast message status update: ${(0, redact_1.maskMessageId)(messageId)} -> ${status}`);
        }
        await this.runStatusHook({
            channel,
            provider: channel === 'whatsapp' ? (inboundProvider ?? 'twilio') : null,
            messageId,
            status,
            errorCode: errorCode ?? null,
            errorMessage: errorMessage ?? null,
            errorCategory: channel === 'whatsapp' && errorCode !== undefined && errorCode !== null
                ? (0, whatsapp_error_codes_1.classifyWhatsAppError)(errorCode)
                : null,
            message,
            businessIdentifier: event.channelAccountId ?? null,
            contactIdentifier: event.contactIdentifier || null,
            bizOpaqueCallbackData: bizOpaqueCallbackData ?? null,
        }, inboundProvider);
    }
    /** 상태 훅(AXRND-501). 실패 처리는 수신 훅과 같다 — 재전송해 주는 경로는 던지고, Twilio 는 로그만. */
    async runStatusHook(hookEvent, inboundProvider) {
        const hook = this.options?.onMessageStatus;
        if (!hook)
            return;
        try {
            await hook(hookEvent);
        }
        catch (error) {
            if (redeliversOnFailure(hookEvent.channel, inboundProvider)) {
                this.logger.error(`Status hook failed for ${(0, redact_1.maskMessageId)(hookEvent.messageId)} -> ${hookEvent.status} — 실패 응답으로 재전송을 기다린다: ${errorText(error)}`);
                throw error;
            }
            this.logger.error(`Status hook failed for ${(0, redact_1.maskMessageId)(hookEvent.messageId)} -> ${hookEvent.status} (재전송 없음): ${errorText(error)}`);
        }
    }
    async handleReactionEvent(event) {
        if (!event.reaction)
            return;
        const { targetMessageId, emoji, action } = event.reaction;
        // Find the target message by channelMessageId
        const message = await this.messageRepository.findByChannelMessageId(targetMessageId);
        if (!message) {
            this.logger.warn(`Reaction target message not found: ${(0, redact_1.maskMessageId)(targetMessageId)}`);
            return;
        }
        // Find the conversation
        const conversation = await this.conversationRepository.findByChannelConversationId(event.channelConversationId);
        if (!conversation) {
            this.logger.warn(`Reaction: conversation not found for ${(0, redact_1.maskIdentifier)(event.channelConversationId)}`);
            return;
        }
        // Store reaction in message metadata
        const metadata = message.metadata ?? {};
        const reactions = metadata.reactions ?? [];
        const reactedBy = event.contactIdentifier;
        // WhatsApp 은 한 사람이 메시지 하나에 반응을 하나만 단다 — 새 반응은 앞의 것을 바꾼 것이다.
        const onePerUser = conversation.channel === 'whatsapp';
        // 화면은 소켓 이벤트로 이모지별 수를 더하고 뺀다. 저장과 같아지게 지운 것은 unreact 로, 더한 것만
        // react 로 알린다(같은 반응이 다시 와도 두 번 세지 않는다).
        const removed = [];
        const removeByUser = (match) => {
            for (let i = reactions.length - 1; i >= 0; i--) {
                if (reactions[i].reactedBy === reactedBy && match(reactions[i])) {
                    removed.push(reactions[i].emoji);
                    reactions.splice(i, 1);
                }
            }
        };
        let added = false;
        if (action === 'react') {
            if (onePerUser)
                removeByUser((r) => r.emoji !== emoji);
            const alreadyExists = reactions.some(r => r.emoji === emoji && r.reactedBy === reactedBy);
            if (!alreadyExists) {
                reactions.push({ emoji, reactedBy });
                added = true;
            }
        }
        else if (!emoji) {
            // 이모지 없이 온 반응 지우기(Cloud API 등) — 그 사람의 반응을 지운다.
            removeByUser(() => true);
        }
        else {
            removeByUser((r) => r.emoji === emoji);
        }
        if (!added && removed.length === 0) {
            this.logger.log(`Reaction ${action} on message ${message.id}: no change`);
            return;
        }
        // Update message metadata with reactions
        if (this.messageRepository.updateMetadata) {
            await this.messageRepository.updateMetadata(message.id, { reactions });
        }
        // Emit real-time event
        if (this.omnichannelGateway) {
            for (const removedEmoji of removed) {
                this.omnichannelGateway.emitMessageReaction(conversation.id, {
                    messageId: message.id,
                    emoji: removedEmoji,
                    action: 'unreact',
                    reactedBy,
                });
            }
            if (added) {
                this.omnichannelGateway.emitMessageReaction(conversation.id, {
                    messageId: message.id,
                    emoji,
                    action: 'react',
                    reactedBy,
                });
            }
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
            this.logger.log(`Created conversation from webhook: ${(0, redact_1.maskIdentifier)(event.channelConversationId)}`);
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
    __param(9, (0, common_1.Optional)()),
    __metadata("design:paramtypes", [Object, Object, Object, Object, whatsapp_adapter_1.WhatsAppAdapter,
        instagram_adapter_1.InstagramAdapter,
        omnichannel_gateway_1.OmnichannelGateway,
        conversation_service_1.ConversationService,
        message_service_1.MessageService,
        whatsapp_cloud_adapter_1.WhatsAppCloudAdapter])
], WebhookService);
//# sourceMappingURL=webhook.service.js.map