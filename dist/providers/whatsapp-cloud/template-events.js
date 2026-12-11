"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.TEMPLATE_WEBHOOK_FIELDS = void 0;
exports.isTemplateWebhookField = isTemplateWebhookField;
exports.parseTemplateChange = parseTemplateChange;
const cloud_status_1 = require("../template-manager/cloud-status");
const webhook_values_1 = require("./webhook-values");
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
    const messagingAccountId = (0, webhook_values_1.idString)(entry.id);
    if (!messagingAccountId)
        return { skip: '메시징 계정 id(entry.id) 없음' };
    if (typeof value !== 'object' || value === null)
        return { skip: 'value 가 객체가 아님' };
    const record = value;
    const templateName = (0, webhook_values_1.str)(record.message_template_name);
    if (!templateName)
        return { skip: '템플릿 이름 없음' };
    const base = {
        provider: 'meta_cloud',
        messagingAccountId,
        templateId: (0, webhook_values_1.idString)(record.message_template_id),
        templateName,
        language: (0, webhook_values_1.str)(record.message_template_language) ?? '',
        occurredAt: (0, webhook_values_1.epochSeconds)(entry.time),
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
    const providerStatus = (0, webhook_values_1.str)(record.event);
    if (!providerStatus)
        return { skip: '상태(event) 없음' };
    const reason = (0, webhook_values_1.str)(record.reason);
    const rejection = (0, webhook_values_1.objectOf)(record.rejection_info);
    const disable = (0, webhook_values_1.objectOf)(record.disable_info);
    const other = (0, webhook_values_1.objectOf)(record.other_info);
    return {
        event: {
            ...base,
            type: 'status',
            status: (0, cloud_status_1.toCloudApprovalStatus)(providerStatus),
            providerStatus,
            reason: reason && reason.toUpperCase() !== 'NONE' ? reason : null,
            category: (0, webhook_values_1.str)(record.message_template_category),
            rejection: rejection
                ? { reason: (0, webhook_values_1.str)(rejection.reason), recommendation: (0, webhook_values_1.str)(rejection.recommendation) }
                : null,
            disabledAt: disable ? (0, webhook_values_1.epochSeconds)(disable.disable_date) : null,
            otherInfo: other ? { title: (0, webhook_values_1.str)(other.title), description: (0, webhook_values_1.str)(other.description) } : null,
        },
    };
}
function categoryEvent(base, record) {
    const category = (0, webhook_values_1.str)(record.new_category);
    if (!category)
        return { skip: '카테고리(new_category) 없음' };
    const upcoming = (0, webhook_values_1.str)(record.correct_category);
    if (upcoming) {
        return {
            event: {
                ...base,
                type: 'category',
                phase: 'impending',
                category,
                previousCategory: null,
                upcomingCategory: upcoming,
                upcomingAt: (0, webhook_values_1.epochSeconds)(record.category_update_timestamp),
            },
        };
    }
    return {
        event: {
            ...base,
            type: 'category',
            phase: 'changed',
            category,
            previousCategory: (0, webhook_values_1.str)(record.previous_category),
            upcomingCategory: null,
            upcomingAt: null,
        },
    };
}
function qualityEvent(base, record) {
    const quality = (0, webhook_values_1.str)(record.new_quality_score);
    if (!quality)
        return { skip: '품질 점수(new_quality_score) 없음' };
    return {
        event: {
            ...base,
            type: 'quality',
            quality,
            previousQuality: (0, webhook_values_1.str)(record.previous_quality_score),
        },
    };
}
//# sourceMappingURL=template-events.js.map