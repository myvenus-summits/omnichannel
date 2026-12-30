import { ModuleMetadata, Type, InjectionToken, OptionalFactoryDependency, Provider } from '@nestjs/common';
import type { IConversationRepository, IMessageRepository, IQuickReplyRepository, IContactChannelRepository } from './repository.interface';
import type { IMessageTemplateRepository, ITemplateHistoryRepository } from './message-template.interface';
import type { IStorageAdapter } from './storage.interface';
import type { ChannelType, MessageContentType, MessageStatus, WhatsAppProvider } from '../types';
import type { WhatsAppErrorCategory } from '../providers/whatsapp-error-codes';
import type { IConversation } from './conversation.interface';
import type { IMessage } from './message.interface';
import type { WhatsAppCloudTemplate } from '../providers/whatsapp-cloud/send';
import type { TemplateHookEvent } from '../providers/whatsapp-cloud/template-events';
import type { UserPreferenceHookEvent } from '../providers/whatsapp-cloud/user-preference-events';
import type { InboundQuarantineOptions } from './inbound-quarantine.interface';
import type { IArchivedConversationRepository } from '../services/archive.service';
import type { IMasterTemplateRepository, ITemplateDeploymentRepository } from './master-template.interface';
/**
 * Twilio 설정
 */
export interface TwilioConfig {
    accountSid: string;
    authToken: string;
    conversationsServiceSid?: string;
    whatsappNumber?: string;
    apiKeySid?: string;
    apiKeySecret?: string;
}
/**
 * Meta (Instagram/Messenger) 설정
 */
export interface MetaConfig {
    appId: string;
    appSecret: string;
    accessToken: string;
    /**
     * `accessToken` 의 만료 시각. 지났으면 Instagram 이름 조회(`fetchUserProfile`)를 부르지 않는다 —
     * 401 이 정해진 호출이고, 메시지 수신 처리가 그 응답을 기다린다. 없거나 null 이면 만료로 보지 않는다.
     * 발송에는 쓰지 않는다(실패가 그대로 직원에게 보여야 한다).
     * @since 1.22.3
     */
    accessTokenExpiresAt?: Date | null;
    webhookVerifyToken: string;
    /**
     * Facebook Page ID (used for Instagram messaging endpoint)
     * This is the Page that is connected to your Instagram Business Account
     */
    pageId?: string;
    /**
     * Instagram Business Account ID (used for direction detection)
     * This is the Instagram account connected to your Facebook Page
     */
    instagramBusinessAccountId?: string;
}
/**
 * WhatsApp Cloud API 설정 (AXRND-188)
 *
 * 앱 단위 값(`appSecret` · `webhookVerifyToken`)은 모듈 옵션 `whatsappCloud` 에, 번호 단위 값
 * (`phoneNumberId` · `messagingAccountId`)은 채널 설정(`channelCredentialsResolver` ·
 * `webhookChannelResolver` 결과)에 둔다. 토큰(`accessToken`)은 둘 다 된다 — 채널 값이 우선한다.
 */
export interface WhatsAppCloudConfig {
    /** 시스템 사용자 토큰(`whatsapp_business_messaging`). */
    accessToken?: string;
    /** 발송 번호의 Cloud API id. 번호 단위. */
    phoneNumberId?: string;
    /**
     * 우리 메시징 계정 id. 한 토큰이 같은 번호의 메시징 계정 여럿(Twilio 것 포함)에 닿을 때 발송에 싣는다.
     * 미검증 — 넣지 않으면 보내지 않는다.
     */
    messagingAccountId?: string;
    /** 웹훅 서명(`X-Hub-Signature-256`) 검증용 앱 시크릿. 앱 단위. */
    appSecret?: string;
    /** 웹훅 등록 GET 챌린지의 검증 토큰. 앱 단위. */
    webhookVerifyToken?: string;
    /**
     * 앱 id. 템플릿 헤더 이미지 업로드(Resumable Upload API `/{app-id}/uploads`)에만 쓴다. 앱 단위.
     * `createTemplateManager` 의 Cloud 계정에 넘긴다. @since 1.14.0
     */
    appId?: string;
    /** @default 'v27.0' */
    graphApiVersion?: string;
    /**
     * 마케팅 템플릿을 Marketing Messages API(`POST /{phone_number_id}/marketing_messages`)로 보낸다. 앱 단위.
     * 카테고리가 `MARKETING` 인 템플릿(`WhatsAppCloudTemplate.category`)만 해당하고, utility · authentication 과
     * 카테고리를 모르는 템플릿은 `/messages` 그대로다 — `/marketing_messages` 는 마케팅 템플릿만 받는다.
     * `product_policy: CLOUD_API_FALLBACK` 을 싣는다: 메시징 계정이 MM API 온보딩 전이면 Meta 가 Cloud API 로
     * 보낸다(Meta 'Send marketing messages' 문서). 응답 · 상태 웹훅 모양은 `/messages` 와 같다(wamid).
     * @default false
     * @since 1.17.0
     */
    marketingMessages?: boolean;
}
/**
 * Repository 설정
 * 외부에서 Repository 구현체를 주입
 */
export interface RepositoryConfig {
    /**
     * Conversation Repository 구현체
     */
    conversationRepository: IConversationRepository;
    /**
     * Message Repository 구현체
     */
    messageRepository: IMessageRepository;
    /**
     * QuickReply Repository 구현체
     */
    quickReplyRepository: IQuickReplyRepository;
    /**
     * ContactChannel Repository 구현체 (선택)
     */
    contactChannelRepository?: IContactChannelRepository;
    /**
     * MessageTemplate Repository 구현체 (선택)
     */
    messageTemplateRepository?: IMessageTemplateRepository;
    /**
     * TemplateHistory Repository 구현체 (선택)
     */
    templateHistoryRepository?: ITemplateHistoryRepository;
    /**
     * ArchivedConversation Repository 구현체 (선택)
     * 아카이브된 대화 목록 저장용
     */
    archivedConversationRepository?: IArchivedConversationRepository;
    /**
     * MasterTemplate Repository 구현체 (선택)
     * 마스터 템플릿 원본 관리용
     */
    masterTemplateRepository?: IMasterTemplateRepository;
    /**
     * TemplateDeployment Repository 구현체 (선택)
     * 지점별 배포 결과 추적용
     */
    deploymentRepository?: ITemplateDeploymentRepository;
}
/**
 * Channel Credentials Resolver
 * 채널 설정 ID로 동적으로 credentials를 가져오는 콜백
 * @since 1.1.0
 */
export type ChannelCredentialsResolver = (channelConfigId: number) => Promise<{
    twilio?: TwilioConfig;
    meta?: MetaConfig;
    /** @since 1.11.0 */
    whatsappCloud?: WhatsAppCloudConfig;
    /**
     * 이 채널(번호)의 WhatsApp 공급사 — 발송 어댑터를 이 값으로 고른다. 없으면 `twilio`.
     * **`webhookChannelResolver` 결과의 같은 필드와 반드시 같은 값을 준다.** 수신은 그쪽 값으로 거른다 —
     * 어긋나면 발송은 Cloud API 로 나가는데 수신은 Twilio 경로만 저장하는 반쪽 전환이 된다.
     * @since 1.11.0
     */
    whatsappProvider?: WhatsAppProvider;
}>;
/**
 * Channel Config Resolver (webhook 수신 시 사용)
 * 수신 식별자(전화번호, IG 계정 등)로 channel config를 조회
 * @since 1.1.0
 */
export interface ResolvedChannelConfig {
    channelConfigId: number;
    clinicId: number;
    tenantContext?: Record<string, unknown>;
    twilio?: TwilioConfig;
    meta?: MetaConfig;
    /** @since 1.11.0 */
    whatsappCloud?: WhatsAppCloudConfig;
    /**
     * 이 채널(번호)의 WhatsApp 공급사. 없으면 `twilio`.
     *
     * 라우팅이 꺼진 번호는 Twilio 와 Cloud API 앱이 같은 메시지를 **둘 다** 받는다(실번호에서 확인).
     * 그래서 수신은 이 값과 같은 경로로 온 것만 저장한다 — 다른 경로로 온 같은 메시지는 버린다.
     * 상태 콜백은 경로를 가리지 않는다(메시지 id 로 찾으므로 중복이 생기지 않는다).
     * `channelCredentialsResolver` 결과의 같은 필드(발송 어댑터 선택)와 반드시 같은 값을 준다.
     * @since 1.11.0
     */
    whatsappProvider?: WhatsAppProvider;
}
export type WebhookChannelResolver = (channel: string, identifier: string) => Promise<ResolvedChannelConfig | null>;
export interface AutoAssigneeOnFirstReplyContext {
    conversation: import('./conversation.interface').IConversation;
    senderUserId?: number;
    senderName?: string;
    senderRole?: string;
}
export type AutoAssigneeOnFirstReplyResolver = (context: AutoAssigneeOnFirstReplyContext) => Promise<number | null> | number | null;
/**
 * Omnichannel 모듈 설정 옵션
 */
export interface OmnichannelModuleOptions {
    /**
     * Repository 설정
     * forRootAsync에서 주입 필수
     */
    repositories?: RepositoryConfig;
    /**
     * Twilio 설정 (WhatsApp용)
     * 싱글테넌트 또는 기본 credentials로 사용
     */
    twilio?: TwilioConfig;
    /**
     * Meta 설정 (Instagram/Messenger용)
     * 싱글테넌트 또는 기본 credentials로 사용
     */
    meta?: MetaConfig;
    /**
     * WhatsApp Cloud API 앱 설정 — 앱 시크릿 · 웹훅 검증 토큰 · 기본 토큰.
     * 없으면 `/webhooks/whatsapp-cloud` 는 모든 요청을 거부한다(서명을 검증할 수 없다).
     * @since 1.11.0
     */
    whatsappCloud?: WhatsAppCloudConfig;
    /**
     * Cloud API 번호로 템플릿을 보낼 때, 호스트가 넘긴 템플릿 값(지금은 Twilio ContentSid)을 Cloud API
     * 템플릿(이름 + 언어 + 구성 요소)으로 바꾼다. `null` 이면 그 템플릿은 보내지 않는다.
     *
     * Twilio 에서 옮겨 온(`migrate_message_templates`) 템플릿이면 `createTwilioMigratedTemplateResolver` 를
     * 그대로 넘긴다(1.13.0~) — Twilio 는 Meta 이름에 ContentSid 를 붙이고 변수 번호를 다시 매기므로, 직접 짤 때도
     * 변수를 번호순으로 본문에 넣으면 안 된다(README 「템플릿 대응」).
     *
     * `cloud:<언어>:<이름>` 형식(`encodeCloudTemplateId`)으로 넘긴 값은 이 훅을 거치지 않는다.
     * @since 1.11.0
     */
    whatsappCloudTemplateResolver?: (templateId: string, variables: Readonly<Record<string, string>>, context: {
        channelConfigId: number | null;
        clinicId: number | null;
    }) => Promise<WhatsAppCloudTemplate | null> | WhatsAppCloudTemplate | null;
    /**
     * 채널 설정 ID로 동적 credentials 조회
     * 멀티테넌트 환경에서 병원별 credentials를 가져올 때 사용
     * 설정 시 twilio/meta 기본값보다 우선
     * @since 1.1.0
     */
    channelCredentialsResolver?: ChannelCredentialsResolver;
    /**
     * Webhook 수신 시 수신 식별자로 channel config 조회
     * 멀티테넌트 환경에서 webhook → clinic 매핑에 사용
     * @since 1.1.0
     */
    webhookChannelResolver?: WebhookChannelResolver;
    /**
     * 지점 ID로 Twilio credentials 조회
     * 마스터 템플릿 배포 시 지점별 Twilio 계정 정보를 가져올 때 사용
     * @since 1.9.0
     */
    clinicCredentialsResolver?: (clinicId: number) => Promise<TwilioConfig>;
    /**
     * 첫 outbound human reply 이후 담당자 자동 배정 정책을 host product가 결정
     * 패키지는 generic orchestration만 수행하고, role/권한 규칙은 각 product에서 주입한다.
     */
    resolveAutoAssigneeOnFirstReply?: AutoAssigneeOnFirstReplyResolver;
    /**
     * 애플리케이션 URL (웹훅 검증용)
     */
    appUrl?: string;
    /**
     * 서명(`X-Twilio-Signature`) 또는 토큰이 없는 Twilio 웹훅을 받는다 — 로컬 개발 전용.
     * 기본은 환경과 무관하게 401 이다(MW-387). `NODE_ENV=production` 에서는 켜도 무시한다.
     * 서명이 있는데 틀린 요청은 이 값과 무관하게 항상 401 이다.
     * @default false
     */
    allowUnsignedTwilioWebhooks?: boolean;
    /**
     * WebSocket 게이트웨이 활성화 여부
     * @default true
     */
    enableWebSocket?: boolean;
    /**
     * 컨트롤러 등록 여부
     * false로 설정하면 컨트롤러를 직접 등록해야 함
     * @default true
     */
    enableControllers?: boolean;
    /**
     * Storage adapter for archiving
     * Implement IStorageAdapter (e.g., S3StorageAdapter)
     */
    storageAdapter?: IStorageAdapter;
    /**
     * 신규 인바운드 대화 생성 시 호출되는 콜백
     * 처음 연락하는 고객의 WhatsApp 메시지 수신 시 호스트에서 자동 응답 등을 처리
     * optional — 등록하지 않으면 호출되지 않음
     */
    onNewInboundConversation?: (context: {
        conversation: import('./conversation.interface').IConversation;
        message: import('./message.interface').IMessage;
        channel: string;
    }) => Promise<void> | void;
    /**
     * 수신 메시지 훅(AXRND-501) — 공급사(Twilio · Cloud API)와 무관한 같은 모양으로, **저장한 뒤** 부른다.
     * 수신거부 키워드(STOP · START) · legacy 안내처럼 Twilio 라우트 미들웨어에 붙어 있던 처리를 옮겨 오는 자리다.
     *
     * - 수신(inbound) 메시지만, 그 번호의 `whatsappProvider` 경로로 와서 저장된 것만 부른다(병행 기간에 다른
     *   경로로 온 같은 메시지는 저장하지 않으므로 훅도 부르지 않는다).
     * - **실패하면**: 다시 보내 주는 경로(Cloud API · Instagram)는 웹훅이 500 으로 끝나 Meta 가 다시 보낸다.
     *   다시 온 메시지는 이미 저장돼 있으므로 저장은 건너뛰고 **훅만 다시 부른다**(`isRetry: true`). 메시지
     *   metadata 의 `omnichannelInboundHook`(`pending` → `done`)로 판정하므로 `IMessageRepository.updateMetadata`
     *   (병합)가 있어야 한다 — 없으면 다시 부르지 않는다(경고). Twilio 경로는 다시 보내지 않으므로 실패를 로그로만
     *   남긴다.
     * - 그래서 **같은 메시지로 두 번 이상 불릴 수 있다** — 멱등이어야 한다.
     * - 웹훅 응답이 훅을 기다린다. 오래 걸리는 일(발송 · 외부 호출)은 호스트가 큐로 넘긴다.
     */
    onInboundMessage?: (event: InboundMessageHookEvent) => Promise<void> | void;
    /**
     * 상태 콜백 훅(AXRND-501) — 상태를 반영한 **뒤에** 부른다(역행이라 건너뛴 상태는 부르지 않는다).
     * 템플릿 실패 감지 · 알림처럼 `webhooks/twilio/status` 미들웨어에 붙어 있던 처리를 옮겨 오는 자리다.
     * 실패 처리는 `onInboundMessage` 와 같다(Cloud API 는 500 → 재전송 → 같은 상태로 다시 불린다). 멱등이어야 한다.
     * 상태 콜백은 발송량의 몇 배로 오므로, 필요 없는 상태는 맨 앞에서 거른다.
     */
    onMessageStatus?: (event: MessageStatusHookEvent) => Promise<void> | void;
    /**
     * WhatsApp Cloud API 템플릿 웹훅 훅(AXRND-188) — 심사 결과 · 정지 · 비활성 · 삭제(`type: 'status'`),
     * Meta 의 카테고리 재분류 예고 · 확정(`'category'`), 품질 점수 변화(`'quality'`)를 같은 콜백으로 받는다.
     * 템플릿 상태를 폴링하던 배치를 줄이는 자리다. 앱 웹훅 구독에 `message_template_status_update` ·
     * `template_category_update` · `message_template_quality_update` field 를 켜야 온다.
     *
     * - **병원은 `messagingAccountId` 로 정한다.** 앱에 구독된 모든 메시징 계정(파트너 공유 포함)의 이벤트가
     *   같은 URL 로 온다. 이름만으로 찾으면 다른 병원의 같은 이름 템플릿을 고친다.
     * - **실패하면** 웹훅이 500 으로 끝나 Meta 가 같은 요청을 다시 보낸다(최대 7일) — 멱등이어야 한다.
     * - 웹훅은 늦거나 순서가 바뀌어 올 수 있다. 지금 상태로 판단해야 하는 일(발송 막기 · 다시 열기)은
     *   `createTemplateManager(...).getReviewStatus` 로 다시 읽는다. 상태가 아닌 사건(`FLAGGED` · `REINSTATED` …)은
     *   `status: 'unknown'` 으로 온다.
     * - 등록하지 않으면 템플릿 웹훅은 경고 로그만 남기고 200 이다.
     * @since 1.15.0
     */
    onTemplateEvent?: (event: TemplateHookEvent) => Promise<void> | void;
    /**
     * WhatsApp Cloud API 마케팅 수신 설정 웹훅 훅(AXRND-190) — 고객이 WhatsApp 에서 우리 비즈니스의 마케팅
     * 메시지를 끄거나(`stop`) 다시 켤 때(`resume`). 앱 웹훅 구독에 `user_preferences` field 를 켜야 온다.
     *
     * - Meta 는 끈 고객에게 마케팅 템플릿을 보내지 않는다(상태 웹훅 `failed` · 131050). 호스트의 수신거부 기록 ·
     *   발송 대상 제외를 맞추는 자리다.
     * - **실패하면** 웹훅이 500 으로 끝나 Meta 가 같은 요청을 다시 보낸다 — 멱등이어야 한다. 늦거나 순서가 바뀌어
     *   올 수 있으므로 최신 선택은 `occurredAt` 으로 가린다(나중에 온 옛 `stop` 이 새 `resume` 을 덮지 않게).
     * - 고객 번호(`contactIdentifier`)가 없는 이벤트도 온다(사용자 이름만 쓰는 고객).
     * - 등록하지 않으면 경고 로그만 남기고 200 이다.
     * @since 1.18.0
     */
    onUserPreference?: (event: UserPreferenceHookEvent) => Promise<void> | void;
    /**
     * 수신 영구 실패 격리(AXRND-188 3차 ③) — WhatsApp Cloud API · Instagram 웹훅.
     *
     * 한 요청의 이벤트는 하나가 실패해도 나머지를 계속 처리하고, 실패가 있으면 500 으로 끝내 Meta 재전송을
     * 기다린다(이건 이 옵션과 무관하게 늘 그렇다). 이 옵션이 있으면, 실패한 이벤트가 생긴 지 `afterMs` 가
     * 지났을 때 그 이벤트 하나만 `store` 에 넘기고 실패로 세지 않는다 — 다른 실패가 없으면 200.
     * 고정 표식 `inbound_event_quarantined` 로 ERROR 로그를 남긴다(알람). 원인을 고친 뒤
     * `WebhookService.replayQuarantinedEvent` 로 되살린다.
     *
     * 없으면 동작은 1.15.0 과 같다(실패는 계속 500 → 재전송). Instagram 은 실패가 1시간 이어지면 Meta 가
     * 웹훅 구독을 해제하므로 Instagram 을 받는 호스트는 등록을 권한다.
     * @since 1.16.0
     */
    inboundQuarantine?: InboundQuarantineOptions;
    /**
     * 수신 미디어 URL을 변환하는 훅 (예: Twilio URL → S3 업로드)
     * @param url - 원본 미디어 URL
     * @param contentType - 미디어 타입 (image, video, audio, contact, file)
     * @param config - 채널 설정 (twilio credentials 포함)
     * @returns 변환된 URL 문자열, 또는 URL과 함께 메시지 metadata 에 병합할 부가
     *   정보를 담은 객체(예: vCard 파싱 결과인 contactName/contactPhone).
     *   메타데이터가 필요없는 케이스(image/video/file 등)는 기존처럼 문자열만
     *   반환하면 된다 — 하위 호환.
     */
    mediaUrlTransformer?: (url: string, contentType: string, config: ResolvedChannelConfig) => Promise<string | {
        url: string;
        metadata?: Record<string, unknown>;
    }>;
    /**
     * URL 대신 id 로 온 수신 미디어(WhatsApp Cloud API)를 호스트 저장소에 올리는 훅.
     *
     * 패키지가 Meta 인증 · 다운로드를 하고(다운로드 URL 은 5분 뒤 만료) 바이트를 넘긴다. 호스트는 올리고
     * 그 URL 을 돌려주면 된다. 없거나 실패하면 메시지는 미디어 URL 없이 저장되고 `metadata.mediaId` 만
     * 남는다. Twilio 경로는 지금처럼 `mediaUrlTransformer` 를 쓴다.
     *
     * **저장소 키는 `channelMessageId` 로 정한다.** Meta 재전송이 처리 중인 요청과 겹치면 같은 미디어가
     * 두 번 올라올 수 있다. 같은 키에 덮어쓰면 참조 없는 객체가 쌓이지 않는다. `fileName` 은 고객이 정한
     * 값을 경로 구분자 · 제어문자를 빼고 넘긴다.
     * @since 1.11.0
     */
    mediaUploader?: (media: {
        data: Buffer;
        mimeType: string;
        fileName?: string;
        contentType: MessageContentType;
        channelMessageId: string;
    }, config: ResolvedChannelConfig | null) => Promise<string | {
        url: string;
        metadata?: Record<string, unknown>;
    }>;
}
/**
 * 비동기 옵션 팩토리
 */
export interface OmnichannelOptionsFactory {
    createOmnichannelOptions(): Promise<OmnichannelModuleOptions> | OmnichannelModuleOptions;
}
/**
 * 비동기 모듈 옵션
 */
export interface OmnichannelModuleAsyncOptions extends Pick<ModuleMetadata, 'imports'> {
    /**
     * useExisting: 기존 프로바이더 사용
     */
    useExisting?: Type<OmnichannelOptionsFactory>;
    /**
     * useClass: 새 인스턴스 생성
     */
    useClass?: Type<OmnichannelOptionsFactory>;
    /**
     * useFactory: 팩토리 함수 사용
     */
    useFactory?: (...args: unknown[]) => Promise<OmnichannelModuleOptions> | OmnichannelModuleOptions;
    /**
     * inject: 팩토리 함수에 주입할 의존성
     */
    inject?: Array<InjectionToken | OptionalFactoryDependency>;
    /**
     * 추가 프로바이더 (Repository 구현체 등)
     */
    extraProviders?: Provider[];
}
export declare const OMNICHANNEL_MODULE_OPTIONS = "OMNICHANNEL_MODULE_OPTIONS";
/**
 * 수신 메시지 훅 이벤트(AXRND-501). Twilio · Cloud API 두 경로에서 같은 모양으로 온다.
 * 값은 저장된 메시지 · 대화에서 꺼낸다 — 다시 부를 때(`isRetry`)도 처음과 같다.
 */
export interface InboundMessageHookEvent {
    channel: ChannelType;
    /** WhatsApp 이면 이 메시지가 들어온 경로. WhatsApp 이 아니면 null. */
    provider: WhatsAppProvider | null;
    channelConfigId: number | null;
    clinicId: number | null;
    tenantContext: Record<string, unknown>;
    /** 받은 비즈니스 번호(`whatsapp:+<숫자>`) 등 채널 계정 식별자. 모르면 null. */
    businessIdentifier: string | null;
    /** 보낸 고객(`whatsapp:+<숫자>` · Instagram 사용자 id). */
    contactIdentifier: string;
    /** 본문. 미디어만 온 메시지면 null. */
    text: string | null;
    /** 템플릿 quick-reply · 인터랙티브 응답의 버튼 id(`metadata.buttonPayload`). 없으면 null. */
    buttonPayload: string | null;
    /** 버튼 제목(`metadata.buttonText`). 없으면 null. */
    buttonText: string | null;
    /** 저장된 메시지(공급사 메시지 id = `message.channelMessageId`). */
    message: IMessage;
    conversation: IConversation;
    /** 이 메시지로 대화가 새로 생겼나. 다시 부를 때는 false. */
    isNewConversation: boolean;
    /** 앞선 시도가 실패해 재전송으로 다시 부르는 중이면 true. */
    isRetry: boolean;
}
/** 상태 콜백 훅 이벤트(AXRND-501). */
export interface MessageStatusHookEvent {
    channel: ChannelType;
    /** WhatsApp 이면 이 상태가 들어온 경로. WhatsApp 이 아니면 null. */
    provider: WhatsAppProvider | null;
    /** 공급사 메시지 id(Twilio SID · Cloud API wamid). */
    messageId: string;
    status: MessageStatus;
    errorCode: number | null;
    errorMessage: string | null;
    /** WhatsApp 오류 코드를 `classifyWhatsAppError` 로 나눈 값. 오류가 없거나 WhatsApp 이 아니면 null. */
    errorCategory: WhatsAppErrorCategory | null;
    /** 상태를 반영한 메시지. 우리 저장소에 없는 메시지(다른 경로로 보낸 알림 등)거나 조회가 실패하면 null. */
    message: IMessage | null;
    businessIdentifier: string | null;
    contactIdentifier: string | null;
    /**
     * Cloud API 로 보낼 때 실은 `biz_opaque_callback_data`(`WhatsAppCloudAdapter.sendTemplate` 의
     * `options.bizOpaqueCallbackData`, AXRND-506). 싣지 않았거나 Twilio · Instagram 이면 null.
     * 같은 WABA 를 구독한 다른 앱 · 환경이 보낸 값도 온다 — 호스트가 자기 값인지 가린다.
     */
    bizOpaqueCallbackData: string | null;
}
//# sourceMappingURL=omnichannel-options.interface.d.ts.map