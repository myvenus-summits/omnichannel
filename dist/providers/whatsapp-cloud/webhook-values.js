"use strict";
/**
 * WhatsApp Cloud API 웹훅 값 읽기 — 파서들이 같이 쓴다(내부 구현, 패키지 루트로 내보내지 않는다).
 * `toWhatsAppAddress` 만 예외로 `webhook-parser` 가 옛 경로 호환을 위해 다시 내보낸다.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.toWhatsAppAddress = toWhatsAppAddress;
exports.str = str;
exports.objectOf = objectOf;
exports.idString = idString;
exports.epochSeconds = epochSeconds;
/** `wa_id` · 표시 번호 → `whatsapp:+<숫자>`. 숫자가 없으면 `null`. */
function toWhatsAppAddress(value) {
    if (typeof value !== 'string')
        return null;
    const digits = value.replace(/\D/g, '');
    return digits ? `whatsapp:+${digits}` : null;
}
function str(value) {
    return typeof value === 'string' && value.trim() !== '' ? value : null;
}
function objectOf(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
        ? value
        : null;
}
/**
 * Meta id → 문자열. 숫자로 오면 안전 정수일 때만 믿는다 — 2^53 을 넘은 숫자는 `JSON.parse` 에서 이미
 * 끝자리가 바뀌어 있어 다른 템플릿을 가리킬 수 있다.
 */
function idString(value) {
    if (typeof value === 'string')
        return /^\d+$/.test(value) ? value : null;
    if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0)
        return String(value);
    return null;
}
/** Meta 타임스탬프는 초 단위 epoch 다. */
function epochSeconds(value) {
    if (typeof value !== 'number' && typeof value !== 'string')
        return null;
    const seconds = Number(value);
    if (!Number.isFinite(seconds) || seconds <= 0)
        return null;
    const date = new Date(seconds * 1000);
    return Number.isNaN(date.getTime()) ? null : date;
}
//# sourceMappingURL=webhook-values.js.map