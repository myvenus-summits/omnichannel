import type { CloudTemplateDefinition } from './template-mapping';
export interface CloudTemplateDraft {
    /** Meta 에 올릴 본문 — 변수를 나온 순서대로 `{{1}}`..`{{n}}` 으로 다시 매겼다. */
    body: string;
    /** 다시 매긴 번호 → 심사용 예시 값. */
    examples: Record<string, string>;
    /** 이미지 헤더 심사용 샘플(https). 본문만인 템플릿은 없다. */
    headerImageUrl?: string;
}
export type CloudTemplateDraftResult = {
    ok: true;
    draft: CloudTemplateDraft;
} | {
    ok: false;
    reason: string;
};
/** 마스터 `types` + 샘플 변수 → Cloud 템플릿 생성 입력(`TemplateManager.create` 의 body · variables · headerImageUrl). */
export declare function cloudDraftFromTwilioTypes(types: Record<string, unknown> | null | undefined, sampleVariables: Readonly<Record<string, unknown>> | null | undefined): CloudTemplateDraftResult;
/**
 * 마스터 `types` → 보낼 때 쓸 Cloud 템플릿 정의(구성 요소 모양). 만들 때(`cloudDraftFromTwilioTypes`)와 같은 모양이라
 * Meta 목록을 다시 읽지 않는다. `buildCloudTemplateFromTwilioContent({ types }, 정의, 변수)` 로 발송 인자를 만든다.
 * 지원하지 않는 종류면 null.
 */
export declare function cloudDefinitionFromTwilioTypes(types: Record<string, unknown> | null | undefined, name: string, language: string, 
/** 마스터 분류. MARKETING 이면 발송이 Marketing Messages API 로 간다(발송 템플릿에 실린다). */
category?: string | null): CloudTemplateDefinition | null;
//# sourceMappingURL=template-content.d.ts.map