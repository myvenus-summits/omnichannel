"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.TEMPLATE_WEBHOOK_FIELDS = void 0;
exports.isTemplateWebhookField = isTemplateWebhookField;
exports.parseTemplateChange = parseTemplateChange;
const cloud_status_1 = require("../template-manager/cloud-status");
/**
 * WhatsApp Cloud API 템플릿 웹훅 3종 → 정규화 이벤트 (AXRND-188 3차 ②).
 *
 * - `message_template_status_update` — 심사 결과 · 정지 · 비활성 · 삭제 등
 * - `template_category_update` — Meta 가 카테고리를 바꾸겠다는 예고(24시간 전)와 바꾼 뒤
 * - `message_template_quality_update` — 품질 점수 변화
 *
 * 모양은 Meta 웹훅 참조 문서(12-11 원문)를 따른다. 실수신 payload 는 아직 없다(호스트 연결 = AXRND-190).
 *
 * ## 이 이벤트는 병원을 모른다
 *
 * `entry[].id` 는 **메시징 계정 id** 다. 앱 하나에 여러 병원의 메시징 계정이 구독돼 있으면(파트너 공유 포함)
 * 모든 병원의 템플릿 이벤트가 같은 콜백 URL 로 온다. 호스트는 `messagingAccountId` 로 병원을 정해야 한다 —
 * 이름만으로 찾으면 다른 병원의 같은 이름 템플릿을 고친다.
 */
exports.TEMPLATE_WEBHOOK_FIELDS = [
    'message_template_status_update',
    'template_category_update',
    'message_template_quality_update',
];
function isTemplateWebhookField(field) {
    return exports.TEMPLATE_WEBHOOK_FIELDS.includes(field);
}
function parseTemplateChange(field, value, entry) {
    const messagingAccountId = idString(entry.id);
    if (!messagingAccountId)
        return { skip: '메시징 계정 id(entry.id) 없음' };
    if (typeof value !== 'object' || value === null)
        return { skip: 'value 가 객체가 아님' };
    const record = value;
    const templateName = str(record.message_template_name);
    if (!templateName)
        return { skip: '템플릿 이름 없음' };
    const base = {
        provider: 'meta_cloud',
        messagingAccountId,
        templateId: idString(record.message_template_id),
        templateName,
        language: str(record.message_template_language) ?? '',
        occurredAt: epochSeconds(entry.time),
    };
    switch (field) {
        case 'message_template_status_update':
            return statusEvent(base, record);
        case 'template_category_update':
            return categoryEvent(base, record);
        case 'message_template_quality_update':
            return qualityEvent(base, record);
    }
}
function statusEvent(base, record) {
    const providerStatus = str(record.event);
    if (!providerStatus)
        return { skip: '상태(event) 없음' };
    const reason = str(record.reason);
    const rejection = objectOf(record.rejection_info);
    const disable = objectOf(record.disable_info);
    const other = objectOf(record.other_info);
    return {
        event: {
            ...base,
            type: 'status',
            status: (0, cloud_status_1.toCloudApprovalStatus)(providerStatus),
            providerStatus,
            reason: reason && reason.toUpperCase() !== 'NONE' ? reason : null,
            category: str(record.message_template_category),
            rejection: rejection
                ? { reason: str(rejection.reason), recommendation: str(rejection.recommendation) }
                : null,
            disabledAt: disable ? epochSeconds(disable.disable_date) : null,
            otherInfo: other ? { title: str(other.title), description: str(other.description) } : null,
        },
    };
}
function categoryEvent(base, record) {
    const category = str(record.new_category);
    if (!category)
        return { skip: '카테고리(new_category) 없음' };
    const upcoming = str(record.correct_category);
    if (upcoming) {
        return {
            event: {
                ...base,
                type: 'category',
                phase: 'impending',
                category,
                previousCategory: null,
                upcomingCategory: upcoming,
                upcomingAt: epochSeconds(record.category_update_timestamp),
            },
        };
    }
    return {
        event: {
            ...base,
            type: 'category',
            phase: 'changed',
            category,
            previousCategory: str(record.previous_category),
            upcomingCategory: null,
            upcomingAt: null,
        },
    };
}
function qualityEvent(base, record) {
    const quality = str(record.new_quality_score);
    if (!quality)
        return { skip: '품질 점수(new_quality_score) 없음' };
    return {
        event: {
            ...base,
            type: 'quality',
            quality,
            previousQuality: str(record.previous_quality_score),
        },
    };
}
// ---------------------------------------------------------------------------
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
//# sourceMappingURL=template-events.js.map