"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.classifyWhatsAppError = classifyWhatsAppError;
exports.shouldPauseBulkSend = shouldPauseBulkSend;
const CATEGORY_BY_CODE = {
    // --- Twilio (대량 발송 실패 상위 코드 포함)
    63016: 'outside_window',
    63018: 'rate_limited',
    63024: 'invalid_recipient',
    63032: 'platform_restriction',
    63049: 'marketing_not_delivered',
    20003: 'auth_failed',
    // --- WhatsApp Cloud API
    131047: 'outside_window',
    131049: 'marketing_not_delivered',
    131050: 'user_opted_out',
    131026: 'invalid_recipient',
    131021: 'invalid_recipient',
    // 이 메시지는 BSUID 수신자에게 못 보낸다(인증 템플릿) — 고객 단위 실패다(Meta business-scoped-user-ids, AXRND-507).
    131062: 'invalid_recipient',
    130429: 'rate_limited',
    131048: 'rate_limited',
    131056: 'rate_limited',
    132000: 'template_error',
    132001: 'template_error',
    132005: 'template_error',
    132007: 'template_error',
    132012: 'template_error',
    132015: 'template_error',
    132016: 'template_error',
    130472: 'platform_restriction',
    131031: 'platform_restriction',
    368: 'platform_restriction',
    131042: 'payment_required',
    190: 'auth_failed',
    131052: 'media_error',
    131053: 'media_error',
    131000: 'provider_unavailable',
    131016: 'provider_unavailable',
};
function classifyWhatsAppError(code) {
    if (code === null || code === undefined || code === '')
        return 'unknown';
    const numeric = typeof code === 'number' ? code : Number(String(code).replace(/[^\d]/g, ''));
    if (!Number.isFinite(numeric))
        return 'unknown';
    return CATEGORY_BY_CODE[numeric] ?? 'unknown';
}
/**
 * 대량 발송을 멈춰야 하는 분류. 계속 보내면 실패만 쌓이거나 번호 품질이 떨어진다.
 * `marketing_not_delivered` · `invalid_recipient` 는 고객 단위 실패라 멈출 이유가 아니다.
 */
function shouldPauseBulkSend(category) {
    return (category === 'rate_limited' ||
        category === 'template_error' ||
        category === 'payment_required' ||
        category === 'auth_failed' ||
        category === 'platform_restriction');
}
//# sourceMappingURL=whatsapp-error-codes.js.map