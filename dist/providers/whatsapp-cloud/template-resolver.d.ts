import type { WhatsAppCloudTemplate } from './send';
/**
 * Twilio 에서 옮겨 온 템플릿용 `whatsappCloudTemplateResolver`. 호스트는 지금처럼 ContentSid 를 넘기고, 이 resolver 가
 * 그 채널의 Twilio Content 정의와 Cloud 메시징 계정의 템플릿 목록을 읽어 Cloud 템플릿으로 바꾼다. 3사 DB 에 대응표를
 * 두지 않는다(AXRND-188 12-10 결정). 규칙과 실측 근거는 `template-mapping.ts` 머리 주석.
 *
 * Twilio 계정이 살아 있는 동안(P5 전)만 쓴다 — Twilio 를 닫기 전에 호스트의 템플릿 참조를 Cloud 이름으로 바꾼다.
 */
export interface TemplateResolverCredentials {
    /** 그 채널의 Twilio 계정. Content 정의(본문 · 버튼의 변수 자리)를 여기서 읽는다. */
    twilio?: {
        accountSid: string;
        authToken: string;
    } | null;
    /** 그 채널의 Cloud 메시징 계정. 템플릿 목록을 여기서 읽는다. */
    whatsappCloud?: {
        accessToken?: string;
        messagingAccountId?: string;
        graphApiVersion?: string;
    } | null;
}
export interface TemplateResolverContext {
    channelConfigId: number | null;
    clinicId: number | null;
}
export interface TwilioMigratedTemplateResolverOptions {
    /** 채널의 자격증명. `channelCredentialsResolver` 를 감싸 넘기면 된다(`channelConfigId` 가 null 이면 호스트가 정한다). */
    getCredentials: (context: TemplateResolverContext) => Promise<TemplateResolverCredentials | null> | TemplateResolverCredentials | null;
    /** 목록 캐시 수명. @default 10분 */
    cacheTtlMs?: number;
    /**
     * 캐시에 없는 ContentSid · 템플릿이 오면, 캐시가 이만큼 묵었을 때 한 번 더 읽는다(방금 만든 템플릿).
     * @default 1분
     */
    missRefreshMs?: number;
    /** 대응을 못 만들었을 때(→ 발송하지 않음). 고객 정보는 싣지 않는다 — ContentSid · 템플릿 이름 · 사유만. */
    onMiss?: (info: {
        templateId: string;
        context: TemplateResolverContext;
        reason: string;
    }) => void;
    fetchImpl?: typeof fetch;
    now?: () => number;
}
/**
 * `whatsappCloudTemplateResolver` 로 넘길 함수를 만든다.
 *
 * - 대응이 없으면 `null`(패키지가 발송을 거부한다) + `onMiss`.
 * - 목록을 읽지 못하면(네트워크 · 자격증명) 예외 — "대응 없음"과 구분해 호스트가 다시 시도할 수 있게 한다.
 *   읽어 둔 목록이 있으면 묵은 목록으로 계속한다.
 */
export declare function createTwilioMigratedTemplateResolver(options: TwilioMigratedTemplateResolverOptions): (templateId: string, variables: Readonly<Record<string, string>>, context: TemplateResolverContext) => Promise<WhatsAppCloudTemplate | null>;
//# sourceMappingURL=template-resolver.d.ts.map