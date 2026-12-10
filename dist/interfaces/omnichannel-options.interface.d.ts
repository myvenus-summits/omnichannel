import { ModuleMetadata, Type, InjectionToken, OptionalFactoryDependency, Provider } from '@nestjs/common';
import type { IConversationRepository, IMessageRepository, IQuickReplyRepository, IContactChannelRepository } from './repository.interface';
import type { IMessageTemplateRepository, ITemplateHistoryRepository } from './message-template.interface';
import type { IStorageAdapter } from './storage.interface';
import type { MessageContentType, WhatsAppProvider } from '../types';
import type { WhatsAppCloudTemplate } from '../providers/whatsapp-cloud/send';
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
    /** @default 'v21.0' */
    graphApiVersion?: string;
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
     * 템플릿(이름 + 언어 + 구성 요소)으로 바꾼다. 대응표는 서비스별 템플릿 복사(A4
     * `migrate_message_templates`) 결과로 호스트가 채운다. `null` 이면 그 템플릿은 보내지 않는다.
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
//# sourceMappingURL=omnichannel-options.interface.d.ts.map