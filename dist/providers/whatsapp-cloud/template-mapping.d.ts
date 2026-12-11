import type { WhatsAppCloudTemplate } from './send';
/**
 * Twilio Content(ContentSid) → Cloud API 템플릿 대응. 외부 호출 없이 값만 다룬다.
 *
 * 12-10 실측(MW 최상위 Twilio 계정 67개 · 그 WABA · `migrate_message_templates` 복사본 67개, 읽기 전용):
 * - Twilio 는 Meta 에 템플릿을 **`<심사 이름>_<ContentSid 소문자>`** 로 등록한다(67/67). 심사 이름만으로는
 *   찾을 수 없고(0/67), 같은 심사 이름 + 언어가 28쌍이라 이름만으로는 고르지도 못한다.
 * - 복사본은 이름 · 언어가 원본과 같고 id 만 새로 붙는다(67/67).
 * - Twilio 는 변수 번호를 **다시 매긴다**: Meta 본문 인자는 Twilio 본문에 변수가 **나온 순서** 1..n 이다(67/67 —
 *   같은 `{{1}}` 이 두 번 나오면 두 번째가 `{{9}}` 가 된다). URL 버튼의 변수는 Meta 버튼 인자 `{{1}}` 이 된다(31/31).
 *   그래서 변수를 번호순으로 본문에 넣는 기본 동작(`bodyComponentsFromVariables`)은 36/67 에서만 맞다.
 * Meta · Twilio 문서는 이 규칙을 적지 않는다(Twilio 는 인증 템플릿에만 `name_of_template_content_sid` 를 적는다).
 * 미디어 · 카드 · 빠른 답장 템플릿과 MD · MV 계정은 Meta 쪽을 읽을 토큰이 없어 미측정이다 → 만든 인자를 Meta 템플릿
 * 구조와 대조하고, 하나라도 어긋나면 만들지 않는다(보내지 않는 쪽이 틀린 문장을 보내는 쪽보다 낫다).
 */
/** Twilio Content API(`/v2/ContentAndApprovals`) 한 줄 중 대응에 쓰는 부분. */
export interface TwilioContentDefinition {
    sid: string;
    language: string;
    /** WhatsApp 심사 요청의 `name`. 심사를 넣지 않았으면 null. */
    approvalName: string | null;
    /** `twilio/text` · `twilio/media` · `twilio/call-to-action` · `twilio/quick-reply` · `twilio/card` · `whatsapp/card` … */
    types: Record<string, unknown>;
}
/** Graph `GET /{메시징 계정}/message_templates` 한 줄 중 대응에 쓰는 부분. */
export interface CloudTemplateDefinition {
    id?: string;
    name: string;
    language: string;
    status?: string;
    /** `MARKETING` · `UTILITY` · `AUTHENTICATION`. 목록 조회가 `category` 를 읽는다. */
    category?: string;
    parameter_format?: string;
    components?: CloudTemplateDefinitionComponent[];
}
export interface CloudTemplateDefinitionComponent {
    type: string;
    format?: string;
    text?: string;
    buttons?: Array<{
        type: string;
        text?: string;
        url?: string;
    }>;
}
export type CloudTemplateMatch = {
    template: CloudTemplateDefinition;
    matchedBy: 'sid_suffix' | 'approval_name';
} | {
    template: null;
    reason: 'not_found' | 'ambiguous_approval_name';
};
export type CloudTemplateBuildResult = {
    ok: true;
    template: WhatsAppCloudTemplate;
} | {
    ok: false;
    reason: string;
};
/** `{{n}}` 를 나온 순서대로. 같은 번호가 두 번 나오면 두 번 센다. */
export declare function variableOccurrences(text: string | undefined | null): string[];
/**
 * ContentSid 에 해당하는 Cloud 템플릿을 고른다.
 * 1. 이름이 `_<ContentSid 소문자>` 로 끝나는 것(실측 규칙). ContentSid 는 계정 안에서 하나뿐이라 꼬리만으로 정해진다.
 *    둘 이상 걸리면(이론상) `<심사 이름>_<sid>` 와 정확히 같은 것 → 언어가 같은 것 순으로 좁힌다.
 * 2. 없으면 심사 이름 + 언어가 정확히 같은 것 — 하나일 때만(같은 이름이 여럿이면 고르지 않는다).
 */
export declare function findCloudTemplateForContent(content: Pick<TwilioContentDefinition, 'sid' | 'language' | 'approvalName'>, templates: readonly CloudTemplateDefinition[]): CloudTemplateMatch;
/**
 * Twilio Content + 발송 변수 → Cloud API 템플릿(이름 · 언어 · 구성 요소).
 *
 * 인자 모양은 Meta 템플릿(`components`)이 정하고, 값은 Twilio 정의에서 변수가 나온 자리로 찾는다.
 * 만들 수 없으면(종류 미지원 · 변수 누락 · Meta 구조와 개수가 다름) `ok: false` 와 사유 — 이 경우 보내지 않는다.
 */
export declare function buildCloudTemplateFromTwilioContent(content: Pick<TwilioContentDefinition, 'types'>, template: CloudTemplateDefinition, variables: Readonly<Record<string, string>>): CloudTemplateBuildResult;
//# sourceMappingURL=template-mapping.d.ts.map