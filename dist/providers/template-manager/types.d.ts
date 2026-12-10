import type { ApprovalStatus } from '../../interfaces/master-template.interface';
/**
 * 템플릿 관리 포트 — 템플릿 목록 · 단건 · 생성 · 심사 제출 · 심사 상태 · 삭제를 공급사(Twilio Content API ·
 * WhatsApp Cloud API) 하나의 모양으로 맞춘다(AXRND-188 3차 ①).
 *
 * 이 폴더는 Nest · DB · 호스트 설정에 기대지 않는다. 어느 병원의 자격증명을 쓸지, 없을 때 어떻게 할지(MW 의 409 ·
 * MD 의 글로벌 폴백)는 호스트가 정하고 여기에는 고른 자격증명만 넘긴다. summits-crm `channel-providers` 의
 * `TemplateManager`(목록 조회만)와 상태 어휘 · "조회 실패는 빈 목록이 아니라 예외" 규칙을 맞췄다 — 그쪽으로 옮길 때
 * 생성 · 심사 · 삭제를 그 포트에 더하면 된다.
 */
export type TemplateProvider = 'twilio' | 'whatsapp_cloud';
export type TemplateCategory = 'UTILITY' | 'MARKETING' | 'AUTHENTICATION';
export interface TwilioTemplateAccount {
    provider: 'twilio';
    accountSid: string;
    authToken: string;
}
export interface WhatsAppCloudTemplateAccount {
    provider: 'whatsapp_cloud';
    /** 시스템 사용자 토큰(`whatsapp_business_management`). */
    accessToken: string;
    /** 템플릿이 사는 메시징 계정(옛 WABA) id. */
    messagingAccountId: string;
    /** 헤더 이미지 업로드(Resumable Upload API `/{app-id}/uploads`)에만 쓴다. 이미지 없는 템플릿은 없어도 된다. */
    appId?: string;
    /** @default 'v21.0' */
    graphApiVersion?: string;
}
export type TemplateAccount = TwilioTemplateAccount | WhatsAppCloudTemplateAccount;
export interface TemplateReview {
    status: ApprovalStatus;
    /** 공급사가 준 원래 값(`received` · `IN_APPEAL` …). `status` 가 `unknown` 일 때 화면에 보일 수 있게 둔다. */
    providerStatus?: string;
    category?: string;
    rejectionReason?: string;
}
export interface ManagedTemplate {
    provider: TemplateProvider;
    /** Twilio ContentSid · Cloud 템플릿 id. 삭제 · 상태 조회는 이 값으로 한다. */
    id: string;
    /** Twilio friendly_name · Cloud 템플릿 이름. 공급사가 이름을 안 주면 빈 문자열(MW-182). */
    name: string;
    language: string;
    /** 본문(`{{1}}` 위치 변수 그대로). 없으면 빈 문자열. */
    body: string;
    /** 변수 → 예시 값. Twilio = Content `variables`, Cloud = 본문 예시(`body_text`). */
    variables: Record<string, string>;
    headerImageUrl?: string;
    review: TemplateReview;
    updatedAt?: Date;
    /** 공급사 원본 — Twilio `types` · Cloud `{ components, parameter_format }`. 미리보기 · 대응표에 쓴다. */
    raw: Record<string, unknown>;
}
export interface ListTemplatesOptions {
    /** 템플릿 이름에 들어 있는 글자. Twilio 는 서버 검색(`ContentName`), Cloud 는 받아 온 목록에서 거른다. */
    search?: string;
    /** 승인된 것만. */
    approvedOnly?: boolean;
    /** 최대 개수. 없으면 전부(Twilio 는 최신 수정순 — MW-269). */
    limit?: number;
}
export interface CreateTemplateInput {
    /** 표시 이름. Twilio 는 friendly_name 그대로, Meta 쪽 이름은 `toMetaTemplateName` 으로 바꾼다. */
    name: string;
    language: string;
    /** 본문. 변수는 `{{1}}` `{{2}}` 위치 표기. */
    body: string;
    /** 변수 번호 → 예시 값. Meta 심사가 예시를 요구한다 — Cloud 는 본문 변수마다 있어야 한다. */
    variables?: Record<string, string>;
    /**
     * 헤더 이미지(https, jpeg · png). **신뢰 판정은 호스트 몫이다**(MW 는 `UploadService.isTrustedMediaUrl`) —
     * Twilio 는 이 URL 을 템플릿에 그대로 싣고, Cloud 는 이 URL 을 내려받아 Meta 에 올린다.
     */
    headerImageUrl?: string;
    /** 있으면 심사까지 넣는다. Twilio 는 생성 뒤 따로 제출, Cloud 는 생성이 곧 제출이라 필수. */
    category?: TemplateCategory;
    /**
     * Cloud 만: Meta 가 내용으로 분류를 바꿔 승인하게 둘지. 기본 꺼짐 — 바뀐 분류로 단가가 모르게 오르지 않게 한다
     * (끄면 분류가 틀렸을 때 거부된다).
     */
    allowCategoryChange?: boolean;
}
export type CreateTemplateReview = {
    outcome: 'submitted';
    review: TemplateReview;
} | {
    outcome: 'not_requested';
}
/** 템플릿은 만들어졌는데 심사 제출이 실패했다. 다시 만들지 말고 `submitForReview` 로 다시 넣는다. */
 | {
    outcome: 'failed';
    error: string;
};
export interface CreateTemplateResult {
    template: ManagedTemplate;
    review: CreateTemplateReview;
}
export interface SubmitForReviewInput {
    /** 심사 이름. Meta 규칙(소문자 · 숫자 · 밑줄)으로 바꿔 보낸다. */
    name: string;
    category: TemplateCategory;
}
export interface TemplateManager {
    readonly provider: TemplateProvider;
    /** 실패하면 예외 — 빈 배열로 접지 않는다(빈 목록과 조회 실패를 가르기 위해). */
    list(options?: ListTemplatesOptions): Promise<ManagedTemplate[]>;
    /** 없으면 `null`. */
    get(id: string): Promise<ManagedTemplate | null>;
    create(input: CreateTemplateInput): Promise<CreateTemplateResult>;
    /** Cloud 는 생성이 곧 제출이라 지금 상태만 돌려준다. */
    submitForReview(id: string, input: SubmitForReviewInput): Promise<TemplateReview>;
    getReview(id: string): Promise<TemplateReview>;
    /** 이미 없으면 `'absent'`(호스트가 기록을 지워도 된다). */
    delete(id: string): Promise<'deleted' | 'absent'>;
}
/** 이 포트가 던지는 오류의 공통 부모. */
export declare class TemplateManagerError extends Error {
    readonly provider: TemplateProvider;
    constructor(message: string, provider: TemplateProvider);
}
/**
 * 공급사가 자격증명을 거부했다(Twilio 401 · 20003 / Graph 190 · 401). 채널 설정을 고쳐야 하는 상태라
 * "확인 불가"로 삼키지 않는다 — 호스트는 409 로 올린다(MW-208 · MW-214).
 */
export declare class TemplateCredentialError extends TemplateManagerError {
}
/** 공급사 오류(자격증명 거부 · 없음 제외). `message` 는 공급사가 준 사유라 화면에 보여도 된다. */
export declare class TemplateProviderError extends TemplateManagerError {
    readonly httpStatus?: number | undefined;
    readonly code?: number | undefined;
    constructor(message: string, provider: TemplateProvider, httpStatus?: number | undefined, code?: number | undefined);
}
/** 공급사에 보내기 전에 우리가 거른 입력(이미지 형식 · 크기, 예시 누락, 분류 누락 …). 호스트는 400 으로 올린다. */
export declare class TemplateInputError extends TemplateManagerError {
}
//# sourceMappingURL=types.d.ts.map