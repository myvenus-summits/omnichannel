import { WhatsAppAdapter } from '../adapters/whatsapp.adapter';
import { InstagramAdapter } from '../adapters/instagram.adapter';
import { WhatsAppCloudAdapter } from '../adapters/whatsapp-cloud.adapter';
import { OmnichannelGateway } from '../gateways/omnichannel.gateway';
import { ConversationService } from './conversation.service';
import { MessageService } from './message.service';
import type { MessageStatus } from '../types';
import type { IConversationRepository, IMessageRepository, IContactChannelRepository, ResolvedChannelConfig } from '../interfaces';
import { type OmnichannelModuleOptions } from '../interfaces';
import type { InstagramWebhookDto } from '../dto/instagram-webhook.dto';
import type { InboundQuarantineSource, QuarantinedInboundEvent } from '../interfaces/inbound-quarantine.interface';
/**
 * 수신 훅 진행 표시(AXRND-501) — 메시지 metadata 의 키. 저장할 때 `pending`, 훅이 끝나면 `done`.
 * 재전송으로 이미 저장된 메시지가 다시 오면 `pending` 일 때만 훅을 다시 부른다. 이 표시가 없는 메시지
 * (훅을 등록하기 전에 저장된 것)는 다시 부르지 않는다.
 */
export declare const INBOUND_HOOK_METADATA_KEY = "omnichannelInboundHook";
/**
 * 수신 격리 로그의 고정 표식(AXRND-188 3차 ③). 호스트 CloudWatch 메트릭 필터가 이 문자열로 격리 건수를 센다 —
 * 바꾸면 필터가 조용히 죽는다.
 */
export declare const INBOUND_QUARANTINE_LOG_MARKER = "inbound_event_quarantined";
/** 격리 기준 나이 기본값. Instagram 은 실패 1시간이면 구독이 해제되므로 훨씬 짧다. */
export declare const DEFAULT_QUARANTINE_AFTER_MS: Readonly<Record<InboundQuarantineSource, number>>;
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
export declare function isPlaceholderContactName(name?: string | null): boolean;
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
export declare function isAdReferral(referral: unknown): boolean;
/**
 * 인바운드 메시지의 referral 로 대화 referral 을 채울지(또는 바꿀지) 정한다.
 *
 * - 대화에 출처 정보가 있는 referral 이 없으면(비어 있거나 `{ numMedia }` 뿐) 채운다.
 * - 대화 referral 이 광고가 아니고 메시지 referral 이 광고면 바꾼다 — 광고가 아닌 것이
 *   먼저 자리를 잡아 뒤의 광고 클릭이 대화에 남지 않던 문제(MD-775).
 * - 광고 referral 끼리는 첫 유입을 유지한다(덮지 않는다).
 */
export declare function shouldReplaceConversationReferral(existingReferral: unknown, messageReferral: unknown): boolean;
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
export declare function isStatusRegression(current: string | null | undefined, next: MessageStatus): boolean;
export declare class WebhookService {
    private readonly options;
    private readonly conversationRepository;
    private readonly messageRepository;
    private readonly contactChannelRepository;
    private readonly whatsappAdapter;
    private readonly instagramAdapter;
    private readonly omnichannelGateway;
    private readonly conversationService;
    private readonly messageService;
    private readonly whatsappCloudAdapter?;
    private readonly logger;
    private readonly appUrl;
    private readonly metaWebhookVerifyToken;
    private readonly webhookChannelResolver;
    private readonly mediaUrlTransformer;
    constructor(options: OmnichannelModuleOptions | undefined, conversationRepository: IConversationRepository, messageRepository: IMessageRepository, contactChannelRepository: IContactChannelRepository | undefined, whatsappAdapter: WhatsAppAdapter, instagramAdapter: InstagramAdapter, omnichannelGateway: OmnichannelGateway, conversationService: ConversationService, messageService: MessageService, whatsappCloudAdapter?: WhatsAppCloudAdapter | undefined);
    handleTwilioWebhook(payload: unknown, preResolvedConfig?: ResolvedChannelConfig | null): Promise<void>;
    /**
     * WhatsApp Cloud API 웹훅 — 서명은 컨트롤러가 이미 검증했다(AXRND-188).
     *
     * 한 요청의 이벤트를 **순서대로** 처리한다. 같은 고객의 메시지 둘이 동시에 처리되면 대화가 두 개
     * 생길 수 있다. 한 이벤트가 실패해도 나머지는 계속 처리하고, 끝에 실패를 올린다 — 컨트롤러가 500 을 주고
     * Meta 가 요청 전체를 다시 보낸다(최대 7일). 이미 저장된 메시지는 메시지 id 로 건너뛰므로 다시 받아도 안전하다.
     * 오래된 이벤트의 실패는 `inboundQuarantine` 이 있으면 격리하고 200 으로 끝낸다(3차 ③).
     */
    handleWhatsAppCloudWebhook(payload: unknown): Promise<void>;
    /**
     * 격리한 이벤트를 다시 처리한다(AXRND-188 3차 ③). 원인을 고친 배포 뒤 호스트가 부른다.
     * 다시 실패하면 격리하지 않고 **던진다** — 호스트는 격리 행을 남겨 둔다. 이미 처리된 메시지는 메시지 id 로
     * 건너뛰므로(수신 훅이 실패했던 메시지는 훅만 다시 부른다) 같은 행을 두 번 되살려도 안전하다.
     */
    replayQuarantinedEvent(item: Pick<QuarantinedInboundEvent, 'source' | 'payload'>): Promise<void>;
    private processWhatsAppCloud;
    /**
     * 템플릿 상태 · 카테고리 · 품질 웹훅 → 호스트 `onTemplateEvent`(AXRND-188 3차 ②).
     *
     * 실패는 다른 이벤트와 같다 — 500 → Meta 재전송(같은 요청의 메시지는 메시지 id 로 건너뛰고 훅만 다시
     * 불린다, 호스트는 멱등), 오래됐으면 격리.
     */
    private templateUnits;
    /**
     * 마케팅 수신 설정 웹훅(`user_preferences`) → 호스트 `onUserPreference`(AXRND-190). 실패 · 격리는 템플릿
     * 웹훅과 같다. 로그 라벨에 고객 번호를 싣지 않는다.
     */
    private userPreferenceUnits;
    /**
     * 이벤트를 하나씩 처리한다. 하나가 실패해도 나머지는 계속하고, 끝에 첫 실패를 올린다(컨트롤러 → 500 →
     * 재전송). 실패한 이벤트가 충분히 오래됐고 `inboundQuarantine` 이 있으면 그 이벤트만 격리하고 실패로
     * 세지 않는다(3차 ③). 형제가 이미 처리됐어도 재전송은 안전하다 — 메시지 id 로 건너뛴다.
     */
    private runIsolated;
    /** 격리했으면 true. 격리 설정이 없거나, 아직 젊거나, 시각을 모르거나, 저장이 실패하면 false(→ 재전송). */
    private quarantine;
    handleMetaWebhook(payload: unknown): Promise<void>;
    handleInstagramWebhook(payload: InstagramWebhookDto): Promise<void>;
    /**
     * Instagram 웹훅 — 한 요청에 이벤트가 여럿 묶여 올 수 있다(Graph 웹훅 문서: 최대 1,000건, 묶음은 보장되지
     * 않음). 예전에는 첫 이벤트만 처리하고 200 을 줘서 나머지가 사라졌다. 이제 전부 순서대로 처리하고 실패는
     * Cloud 와 같이 다룬다(3차 ③). Instagram 은 실패가 1시간 이어지면 구독이 해제되므로 격리 기본값이 짧다.
     */
    private processInstagram;
    verifyMetaWebhook(verifyToken: string, challenge: string): string | null;
    private processEvent;
    private handleMessageEvent;
    /**
     * 웹훅 식별자로 채널 설정을 찾는다(멀티테넌트). 컨트롤러가 서명 검증 때 이미 찾았으면 그것을 쓴다.
     */
    private resolveInboundChannel;
    private isInboundHookPending;
    /** 저장은 됐지만 수신 훅이 실패했던 메시지 — 재전송이 왔을 때 훅만 다시 부른다(AXRND-501). */
    private retryInboundHook;
    /**
     * 수신 훅을 부르고, 끝나면 진행 표시를 `done` 으로 바꾼다. 실패하면 재전송해 주는 경로(Cloud API ·
     * Instagram)는 던져서 웹훅을 500 으로 끝내고, Twilio 경로는 로그만 남긴다(다시 오지 않는다).
     */
    private runInboundHook;
    /**
     * id 로 온 수신 미디어를 내려받아 호스트 `mediaUploader` 로 올린다(Cloud API).
     *
     * 실패해도 던지지 않는다 — 메시지는 미디어 URL 없이 저장하고 `metadata.mediaId` 를 남긴다(Twilio 경로의
     * 변환 실패와 같은 처리). 던지면 Meta 가 요청 전체를 7일간 다시 보내고, 미디어가 지워진 경우 메시지가
     * 끝내 저장되지 않는다.
     */
    private storeInboundMedia;
    /**
     * Instagram 프로필을 contact_channel에 저장 (fire-and-forget)
     */
    private saveInstagramContactProfile;
    private handleStatusUpdate;
    /** 상태 훅(AXRND-501). 실패 처리는 수신 훅과 같다 — 재전송해 주는 경로는 던지고, Twilio 는 로그만. */
    private runStatusHook;
    private handleReactionEvent;
    private handleConversationCreated;
}
//# sourceMappingURL=webhook.service.d.ts.map