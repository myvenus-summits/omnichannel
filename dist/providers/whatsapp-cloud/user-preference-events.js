"use strict";
/**
 * WhatsApp Cloud API `user_preferences` 웹훅 → 정규화 이벤트 (AXRND-190).
 *
 * 고객이 WhatsApp 에서 우리 비즈니스의 마케팅 메시지를 끄거나(`stop`) 다시 켤 때(`resume`) 온다. 모양은 Meta
 * 웹훅 참조 문서 `user_preferences`(12-11 원문)를 따른다. 실수신 payload 는 아직 없다.
 *
 * - Meta 는 끈 고객에게 마케팅 템플릿을 보내지 않는다 — 요청은 받고 상태 웹훅(`failed` · 131050)으로 돌려준다.
 *   이 이벤트는 호스트의 수신거부 기록 · 발송 대상 제외를 Meta 와 맞추는 자리다.
 * - 앱 웹훅 구독에 `user_preferences` field 를 켜야 온다.
 * - `entry[].id` 는 메시징 계정 id 다(템플릿 웹훅과 같다). 어느 번호로 바꿨는지는 `metadata.phone_number_id`.
 * - 고객이 사용자 이름을 쓰고 번호 공유를 막았으면 `wa_id` 가 빠진다 — 그때 `contactIdentifier` 는 null 이고
 *   비즈니스 범위 사용자 id(`user_id`, 켠 계정만)만 올 수 있다.
 * - 관심 있음 · 관심 없음 피드백은 이 웹훅을 부르지 않는다(Meta 마케팅 템플릿 문서).
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.USER_PREFERENCES_FIELD = void 0;
exports.isUserPreferencesField = isUserPreferencesField;
exports.parseUserPreferencesChange = parseUserPreferencesChange;
const webhook_values_1 = require("./webhook-values");
exports.USER_PREFERENCES_FIELD = 'user_preferences';
function isUserPreferencesField(field) {
    return field === exports.USER_PREFERENCES_FIELD;
}
function parseUserPreferencesChange(value, entry) {
    const messagingAccountId = (0, webhook_values_1.idString)(entry.id);
    if (!messagingAccountId)
        return [{ skip: '메시징 계정 id(entry.id) 없음' }];
    if (typeof value !== 'object' || value === null || Array.isArray(value))
        return [{ skip: 'value 가 객체가 아님' }];
    const record = value;
    const items = Array.isArray(record.user_preferences) ? record.user_preferences : [];
    if (items.length === 0)
        return [{ skip: '수신 설정 항목(user_preferences) 없음' }];
    const metadata = (0, webhook_values_1.objectOf)(record.metadata);
    const phoneNumberId = (0, webhook_values_1.str)(metadata?.phone_number_id);
    const businessAddress = (0, webhook_values_1.toWhatsAppAddress)(metadata?.display_phone_number);
    const contacts = Array.isArray(record.contacts) ? record.contacts : [];
    return items.map((raw) => {
        const item = (0, webhook_values_1.objectOf)(raw);
        if (!item)
            return { skip: '수신 설정 항목이 객체가 아님' };
        const providerValue = (0, webhook_values_1.str)(item.value);
        if (!providerValue)
            return { skip: '수신 설정 값(value) 없음' };
        const waId = (0, webhook_values_1.str)(item.wa_id);
        const userId = (0, webhook_values_1.str)(item.user_id);
        if (!waId && !userId)
            return { skip: '고객 식별자(wa_id · user_id) 없음' };
        const normalized = providerValue.trim().toLowerCase();
        const event = {
            provider: 'meta_cloud',
            messagingAccountId,
            phoneNumberId,
            businessAddress,
            contactIdentifier: (0, webhook_values_1.toWhatsAppAddress)(waId),
            userId,
            category: (0, webhook_values_1.str)(item.category),
            preference: normalized === 'stop' || normalized === 'resume' ? normalized : 'unknown',
            providerValue,
            occurredAt: (0, webhook_values_1.epochSeconds)(item.timestamp) ?? (0, webhook_values_1.epochSeconds)(entry.time),
        };
        return { event, value: { ...record, contacts: sameCustomer(contacts, waId, userId), user_preferences: [raw] } };
    });
}
/** 다른 고객의 연락처는 격리 본문에 싣지 않는다. */
function sameCustomer(contacts, waId, userId) {
    return contacts.filter((contact) => {
        const c = (0, webhook_values_1.objectOf)(contact);
        if (!c)
            return false;
        return (waId !== null && c.wa_id === waId) || (userId !== null && c.user_id === userId);
    });
}
//# sourceMappingURL=user-preference-events.js.map