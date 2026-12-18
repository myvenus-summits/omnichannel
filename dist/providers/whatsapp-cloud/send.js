"use strict";
/**
 * WhatsApp Cloud API 발송 몸통(`POST /{phone_number_id}/messages`) 만들기 — 순수 함수만 둔다.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.BIZ_OPAQUE_CALLBACK_DATA_MAX_LENGTH = void 0;
exports.isMarketingTemplate = isMarketingTemplate;
exports.encodeCloudTemplateId = encodeCloudTemplateId;
exports.parseCloudTemplateId = parseCloudTemplateId;
exports.toCloudRecipient = toCloudRecipient;
exports.bodyComponentsFromVariables = bodyComponentsFromVariables;
exports.buildTextPayload = buildTextPayload;
exports.buildMediaPayload = buildMediaPayload;
exports.buildTemplatePayload = buildTemplatePayload;
/** Meta 카테고리가 마케팅인가(대소문자 무시). 모르면 false — 마케팅 전용 경로로 보내지 않는다. */
function isMarketingTemplate(template) {
    return template.category?.trim().toUpperCase() === 'MARKETING';
}
const TEMPLATE_ID_PREFIX = 'cloud:';
/**
 * 템플릿을 문자열 하나로 넘겨야 하는 자리(`ChannelAdapter.sendTemplateMessage` · 메시지 메타데이터)를
 * 위한 표기. `cloud:<언어>:<이름>` — 이름은 소문자 · 숫자 · `_` 만 쓰고, 언어 코드는 `en_US` · `id`
 * 모양이라 `:` 와 겹치지 않는다.
 */
function encodeCloudTemplateId(template) {
    return `${TEMPLATE_ID_PREFIX}${template.language}:${template.name}`;
}
function parseCloudTemplateId(templateId) {
    if (!templateId.startsWith(TEMPLATE_ID_PREFIX))
        return null;
    const rest = templateId.slice(TEMPLATE_ID_PREFIX.length);
    const separator = rest.indexOf(':');
    if (separator <= 0 || separator === rest.length - 1)
        return null;
    return { language: rest.slice(0, separator), name: rest.slice(separator + 1) };
}
/** `whatsapp:+6281..` · `+6281..` · `6281..` → `6281..`(Cloud API 수신자 형식). 숫자가 없으면 `null`. */
function toCloudRecipient(to) {
    const digits = to.replace(/^whatsapp:/i, '').replace(/\D/g, '');
    return digits || null;
}
/**
 * 변수 → 본문 인자. **번호 순서**로 정렬한다 — 문자열 정렬이면 키가 10개를 넘을 때 `'10'` 이 `'2'`
 * 앞에 서서 고객이 값이 뒤섞인 문장을 받는다(summits-crm 원본의 함정).
 */
function bodyComponentsFromVariables(variables) {
    const keys = Object.keys(variables);
    if (keys.length === 0)
        return [];
    const allNumeric = keys.every((key) => /^\d+$/.test(key));
    keys.sort(allNumeric ? (a, b) => Number(a) - Number(b) : undefined);
    return [
        {
            type: 'body',
            parameters: keys.map((key) => ({ type: 'text', text: variables[key] ?? '' })),
        },
    ];
}
/**
 * `biz_opaque_callback_data` 길이 상한 — Meta 메시지 참조 문서 · changelog(256 → 512). 넘기면 어댑터가 보내지
 * 않고 실패로 돌려준다(AXRND-506).
 */
exports.BIZ_OPAQUE_CALLBACK_DATA_MAX_LENGTH = 512;
function envelope(to, extra) {
    const replyTo = extra.replyToExternalId;
    return {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to,
        // Twilio 시절 메시지(SM…)에 답장하면 Meta 가 거절한다 — 그때는 답장 표시만 빼고 보낸다.
        ...(replyTo && replyTo.startsWith('wamid.') ? { context: { message_id: replyTo } } : {}),
        ...(extra.messagingAccountId ? { messaging_account_id: extra.messagingAccountId } : {}),
        ...(extra.bizOpaqueCallbackData ? { biz_opaque_callback_data: extra.bizOpaqueCallbackData } : {}),
    };
}
function buildTextPayload(to, text, extra = {}) {
    return {
        ...envelope(to, extra),
        type: 'text',
        // Twilio 는 링크 미리보기를 자동으로 붙였다. Cloud API 는 켜야 붙는다.
        text: { body: text, preview_url: /https?:\/\//i.test(text) },
    };
}
function buildMediaPayload(to, kind, link, caption, extra = {}) {
    const media = { link };
    if (caption)
        media.caption = caption;
    if (kind === 'document') {
        const fileName = fileNameOf(link);
        if (fileName)
            media.filename = fileName;
    }
    return { ...envelope(to, extra), type: kind, [kind]: media };
}
function buildTemplatePayload(to, template, variables, extra = {}) {
    const components = template.components ?? bodyComponentsFromVariables(variables);
    return {
        ...envelope(to, extra),
        type: 'template',
        template: {
            name: template.name,
            language: { code: template.language },
            ...(components.length > 0 ? { components } : {}),
        },
    };
}
function fileNameOf(link) {
    try {
        const segment = new URL(link).pathname.split('/').pop();
        return segment ? decodeURIComponent(segment) : null;
    }
    catch {
        return null;
    }
}
//# sourceMappingURL=send.js.map