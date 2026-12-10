"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.toMetaTemplateName = toMetaTemplateName;
/**
 * 표시 이름 → Meta 템플릿 이름. Meta 는 소문자 영숫자와 밑줄만, 512자까지 받는다(문서 · 오류 code 100).
 * 사용자가 쓰는 이름에는 대문자 · 공백 · 한글이 섞이니 그대로 보내면 거부된다.
 *
 * 한글만으로 된 이름은 바꾸면 빈 문자열이 된다(예: "재방문 감사"). 그때는 `fallbackSeed` 끝 8자를 붙인다 —
 * Twilio 는 ContentSid(콘텐츠마다 고유라 이름 충돌도 피한다), Cloud 는 만들기 전이라 시각 값을 넘긴다.
 * MW `wa-template.service.ts` 의 같은 이름 함수를 옮겼다.
 */
function toMetaTemplateName(displayName, fallbackSeed) {
    const normalized = (displayName ?? '')
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9_]+/g, '_')
        .replace(/_{2,}/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 512);
    return normalized || `template_${fallbackSeed.slice(-8).toLowerCase()}`;
}
//# sourceMappingURL=meta-template-name.js.map