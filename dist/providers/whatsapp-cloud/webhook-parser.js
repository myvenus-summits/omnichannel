"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.toWhatsAppAddress = void 0;
exports.isWhatsAppCloudPayload = isWhatsAppCloudPayload;
exports.parseWhatsAppCloudWebhook = parseWhatsAppCloudWebhook;
const template_events_1 = require("./template-events");
const user_preference_events_1 = require("./user-preference-events");
const bsuid_1 = require("./bsuid");
const webhook_values_1 = require("./webhook-values");
Object.defineProperty(exports, "toWhatsAppAddress", { enumerable: true, get: function () { return webhook_values_1.toWhatsAppAddress; } });
function isWhatsAppCloudPayload(payload) {
    return (typeof payload === 'object' &&
        payload !== null &&
        payload.object === 'whatsapp_business_account');
}
function parseWhatsAppCloudWebhook(payload) {
    const result = { events: [], templateEvents: [], userPreferenceEvents: [], skipped: [] };
    if (!isWhatsAppCloudPayload(payload)) {
        result.skipped.push({ reason: 'whatsapp_business_account 가 아님' });
        return result;
    }
    for (const entry of arrayOf(payload.entry)) {
        for (const change of arrayOf(entry.changes)) {
            const { field, value } = (change ?? {});
            const entryContext = (entry ?? {});
            if ((0, template_events_1.isTemplateWebhookField)(field)) {
                const parsed = (0, template_events_1.parseTemplateChange)(field, value, entryContext);
                if ('skip' in parsed)
                    result.skipped.push({ reason: parsed.skip, field });
                else
                    result.templateEvents.push({ event: parsed.event, source: singleChangePayload(entryContext, field, value) });
                continue;
            }
            if ((0, user_preference_events_1.isUserPreferencesField)(field)) {
                for (const parsed of (0, user_preference_events_1.parseUserPreferencesChange)(value, entryContext)) {
                    if ('skip' in parsed)
                        result.skipped.push({ reason: parsed.skip, field });
                    else
                        result.userPreferenceEvents.push({
                            event: parsed.event,
                            source: singleChangePayload(entryContext, field, parsed.value),
                        });
                }
                continue;
            }
            // 라우팅(standby · messaging_handovers) · 계정 웹훅은 아직 범위가 아니다.
            if (field !== 'messages') {
                result.skipped.push({ reason: '처리하지 않는 field', field: String(field) });
                continue;
            }
            if (typeof value !== 'object' || value === null)
                continue;
            parseMessagesValue(value, entryContext, result);
        }
    }
    return result;
}
/** 변경 하나만 담은 웹훅 본문(원래 요청과 같은 모양). */
function singleChangePayload(entry, field, value) {
    return {
        object: 'whatsapp_business_account',
        entry: [
            {
                ...(entry.id !== undefined ? { id: entry.id } : {}),
                ...(entry.time !== undefined ? { time: entry.time } : {}),
                changes: [{ field, value }],
            },
        ],
    };
}
function parseMessagesValue(value, entry, result) {
    const phoneNumberId = typeof value.metadata?.phone_number_id === 'string' ? value.metadata.phone_number_id : null;
    const businessAddress = (0, webhook_values_1.toWhatsAppAddress)(value.metadata?.display_phone_number);
    const names = contactNamesOf(value.contacts);
    // 이벤트 하나만 담은 본문의 공통 부분 — 메시지 · 상태 배열과 고객 이름 목록은 이벤트마다 다시 넣는다.
    const { messages: _messages, statuses: _statuses, contacts: _contacts, ...shared } = value;
    const sourceOf = (part) => singleChangePayload(entry, 'messages', { ...shared, ...part });
    for (const raw of arrayOf(value.messages)) {
        const parsed = parseInbound(raw, businessAddress, phoneNumberId, names);
        if ('skip' in parsed) {
            result.skipped.push(parsed.skip);
        }
        else {
            const contact = contactOf(value.contacts, parsed.event.contactIdentifier);
            result.events.push({
                event: parsed.event,
                phoneNumberId,
                occurredAt: epochSecondsToDate(raw.timestamp),
                source: sourceOf({ ...(contact ? { contacts: [contact] } : {}), messages: [raw] }),
            });
        }
    }
    for (const raw of arrayOf(value.statuses)) {
        const event = parseStatus(raw);
        if (event) {
            result.events.push({
                event,
                phoneNumberId,
                occurredAt: epochSecondsToDate(raw.timestamp),
                source: sourceOf({ statuses: [raw] }),
            });
        }
        else {
            result.skipped.push({ reason: '읽을 수 없는 상태', messageType: statusName(raw) });
        }
    }
}
function parseInbound(raw, businessAddress, phoneNumberId, names) {
    if (typeof raw !== 'object' || raw === null)
        return { skip: { reason: '메시지 항목이 객체가 아님' } };
    const record = raw;
    const messageType = typeof record.type === 'string' ? record.type : 'unknown';
    const id = nonEmpty(record.id);
    if (!id)
        return { skip: { reason: '메시지 id 없음', messageType } };
    // 번호가 있으면 번호, 없으면 BSUID(`from_user_id`)로 고객을 가리킨다. Twilio 가 같은 고객을 준 모양과
    // 같다 — 전환 전 Twilio 로 열린 대화에 이어 붙는다(AXRND-507). 둘 다 없으면 키 이름만 남기고 건너뛴다.
    const phone = (0, webhook_values_1.toWhatsAppAddress)(record.from);
    const userAddress = (0, bsuid_1.toWhatsAppUserAddress)(record.from_user_id);
    const contact = phone ?? userAddress;
    if (!contact) {
        return { skip: { reason: 'from · from_user_id 없음', messageType, keys: Object.keys(record).sort() } };
    }
    // 번호 없이 BSUID 만 바뀌었다는 알림(`user_changed_user_id`). 식별자를 옮기는 일은 아직 하지 않는다 —
    // 빈 메시지로 저장하지 않고 건너뛴다.
    if (!phone && messageType === 'system') {
        const systemType = typeof record.system?.type === 'string' ? record.system.type : 'unknown';
        return { skip: { reason: 'BSUID 고객 시스템 메시지 — 식별자 갱신 미구현', messageType: `system:${systemType}` } };
    }
    const timestamp = epochSecondsToDate(record.timestamp) ?? new Date();
    const contactName = names.get(contact);
    const base = {
        channelConversationId: contact,
        contactIdentifier: contact,
        ...(businessAddress ? { channelAccountId: businessAddress } : {}),
        ...(contactName ? { contactName } : {}),
    };
    if (messageType === 'reaction') {
        const target = nonEmpty(record.reaction?.message_id);
        if (!target)
            return { skip: { reason: '반응 대상 id 없음', messageType } };
        const emoji = typeof record.reaction?.emoji === 'string' ? record.reaction.emoji : '';
        return {
            event: {
                type: 'reaction',
                ...base,
                // 반응을 지우면 emoji 가 빈 값으로 온다.
                reaction: { targetMessageId: target, emoji, action: emoji ? 'react' : 'unreact' },
            },
        };
    }
    const content = contentOf(record, messageType);
    const referral = referralOf(record.referral);
    const replyTo = nonEmpty(record.context?.id);
    const message = {
        channelMessageId: id,
        direction: 'inbound',
        senderName: contactName ?? contact,
        contentType: content.contentType,
        ...(content.text !== undefined ? { contentText: content.text } : {}),
        ...(content.mediaRef ? { mediaRef: content.mediaRef } : {}),
        ...(replyTo ? { replyToExternalId: replyTo } : {}),
        timestamp,
        metadata: {
            provider: 'meta_cloud',
            ...(phoneNumberId ? { phoneNumberId } : {}),
            ...(phone ? { waId: phone.replace(/^whatsapp:\+/, '') } : {}),
            ...(typeof record.from_user_id === 'string' && userAddress ? { userId: record.from_user_id } : {}),
            messageType,
            ...content.metadata,
            ...(referral ? { referral } : {}),
            ...(record.context?.forwarded === true ? { forwarded: true } : {}),
            ...(record.context?.frequently_forwarded === true ? { frequentlyForwarded: true } : {}),
            ...(Array.isArray(record.errors) && record.errors.length > 0
                ? { errors: errorCodesOf(record.errors) }
                : {}),
        },
    };
    return { event: { type: 'message', ...base, message } };
}
function contentOf(record, messageType) {
    switch (messageType) {
        case 'text':
            return {
                contentType: 'text',
                ...textOf(typeof record.text?.body === 'string' ? record.text.body : undefined),
                metadata: {},
            };
        // 템플릿 quick-reply 탭. Twilio 경로와 같은 키(buttonPayload · buttonText)로 남긴다 — 소비처가 이
        // 값으로 분기한다(MV-497). 발송 때 payload 를 싣지 않으면 Meta 는 payload 에 버튼 문구를 넣는다.
        case 'button': {
            const text = typeof record.button?.text === 'string' ? record.button.text : undefined;
            const payload = typeof record.button?.payload === 'string' ? record.button.payload : undefined;
            return {
                contentType: 'text',
                ...textOf(text),
                metadata: {
                    ...(payload !== undefined ? { buttonPayload: payload } : {}),
                    ...(text !== undefined ? { buttonText: text } : {}),
                },
            };
        }
        // 인터랙티브 메시지 응답. 버튼과 목록이 다른 키로 온다.
        case 'interactive': {
            const reply = record.interactive?.button_reply ?? record.interactive?.list_reply;
            const title = typeof reply?.title === 'string' ? reply.title : undefined;
            const replyId = typeof reply?.id === 'string' ? reply.id : undefined;
            const description = record.interactive?.list_reply?.description;
            return {
                contentType: 'text',
                ...textOf(title),
                metadata: {
                    ...(replyId !== undefined ? { buttonPayload: replyId } : {}),
                    ...(title !== undefined ? { buttonText: title } : {}),
                    ...(typeof description === 'string' ? { listReplyDescription: description } : {}),
                },
            };
        }
        case 'image':
            return mediaContent('image', record.image);
        case 'sticker':
            return mediaContent('image', record.sticker, { sticker: true });
        case 'video':
            return mediaContent('video', record.video);
        case 'audio':
            return mediaContent('audio', record.audio, record.audio?.voice === true ? { voice: true } : {});
        case 'document': {
            const fileName = typeof record.document?.filename === 'string' ? record.document.filename : undefined;
            return mediaContent('file', record.document, {}, fileName);
        }
        case 'location': {
            const loc = record.location ?? {};
            const label = [loc.name, loc.address].filter((v) => typeof v === 'string' && v !== '');
            const coords = typeof loc.latitude === 'number' && typeof loc.longitude === 'number'
                ? `${loc.latitude},${loc.longitude}`
                : null;
            const text = [...label, coords].filter((v) => !!v).join(' · ');
            return {
                contentType: 'text',
                ...textOf(text || undefined),
                metadata: {
                    location: {
                        ...(typeof loc.latitude === 'number' ? { latitude: loc.latitude } : {}),
                        ...(typeof loc.longitude === 'number' ? { longitude: loc.longitude } : {}),
                        ...(typeof loc.name === 'string' ? { name: loc.name } : {}),
                        ...(typeof loc.address === 'string' ? { address: loc.address } : {}),
                    },
                },
            };
        }
        // 연락처 공유. Twilio 는 vCard 파일로 주고 호스트 변환 훅이 contactName · contactPhone 으로 풀었다.
        // Cloud API 는 구조화된 값을 주므로 같은 키로 바로 채운다.
        case 'contacts': {
            const first = arrayOf(record.contacts)[0];
            const contactName = typeof first?.name?.formatted_name === 'string' ? first.name.formatted_name : undefined;
            const phone = first?.phones?.find((p) => typeof p?.phone === 'string')?.phone;
            return {
                contentType: 'contact',
                ...textOf(contactName),
                metadata: {
                    ...(contactName !== undefined ? { contactName } : {}),
                    // 카드 원본(주소 · 이메일 · 회사 등)은 저장하지 않는다 — 메시지 metadata 는 화면 소켓으로도 나간다.
                    ...(phone !== undefined ? { contactPhone: phone } : {}),
                },
            };
        }
        // unsupported · system · order · request_welcome 등. 본문 없이 종류만 남긴다.
        default:
            return { contentType: 'text', metadata: { unsupportedType: messageType } };
    }
}
function mediaContent(contentType, media, extra = {}, fileName) {
    const id = nonEmpty(media?.id);
    const mimeType = typeof media?.mime_type === 'string' ? media.mime_type : undefined;
    const caption = typeof media?.caption === 'string' && media.caption !== '' ? media.caption : undefined;
    return {
        contentType,
        ...(caption !== undefined ? { text: caption } : {}),
        ...(id
            ? {
                mediaRef: {
                    id,
                    ...(mimeType ? { mimeType } : {}),
                    ...(fileName ? { fileName } : {}),
                },
            }
            : {}),
        metadata: {
            ...(id ? { mediaId: id } : {}),
            ...(mimeType ? { mimeType } : {}),
            ...(fileName ? { fileName } : {}),
            ...extra,
        },
    };
}
/**
 * Click-to-WhatsApp 광고 referral → Twilio 경로와 같은 `CtwaReferral` 모양. 광고 귀속(CAPI · 시트)이
 * 이 객체를 읽으므로 공급사가 바뀌어도 키가 같아야 한다.
 */
function referralOf(raw) {
    if (!raw || typeof raw !== 'object')
        return undefined;
    const pick = (key) => {
        const value = raw[key];
        return typeof value === 'string' && value !== '' ? value : undefined;
    };
    const entries = [
        ['ctwaClid', pick('ctwa_clid')],
        ['sourceId', pick('source_id')],
        ['sourceType', pick('source_type')],
        ['sourceUrl', pick('source_url')],
        ['headline', pick('headline')],
        ['body', pick('body')],
        ['mediaContentType', pick('media_type')],
        ['mediaUrl', pick('image_url') ?? pick('video_url')],
    ];
    const referral = {};
    for (const [key, value] of entries) {
        if (value !== undefined)
            referral[key] = value;
    }
    return Object.keys(referral).length > 0 ? referral : undefined;
}
/**
 * 발신자 이름은 메시지 항목이 아니라 같은 `value` 의 `contacts[]` 에 온다. 메시지의 고객 식별자(번호 또는
 * BSUID)로 짝짓는다 — 배열 위치로 짝지으면 틀린 이름이 저장되고, 대화 이름은 한번 채우면 덮지 않으므로
 * 영구히 남는다.
 */
function addressesOfContact(contact) {
    const { wa_id: waId, user_id: userId } = (contact ?? {});
    return [(0, webhook_values_1.toWhatsAppAddress)(waId), (0, bsuid_1.toWhatsAppUserAddress)(userId)].filter((a) => a !== null);
}
/** 메시지를 보낸 고객의 `contacts[]` 항목. 없으면 null. */
function contactOf(contacts, address) {
    return arrayOf(contacts).find((c) => addressesOfContact(c).includes(address)) ?? null;
}
function contactNamesOf(contacts) {
    const names = new Map();
    for (const contact of arrayOf(contacts)) {
        const name = (contact ?? {}).profile?.name;
        if (typeof name !== 'string' || name.trim() === '')
            continue;
        for (const address of addressesOfContact(contact)) {
            if (!names.has(address))
                names.set(address, name);
        }
    }
    return names;
}
function parseStatus(raw) {
    if (typeof raw !== 'object' || raw === null)
        return null;
    const record = raw;
    const id = nonEmpty(record.id);
    const status = mapStatus(record.status);
    if (!id || !status)
        return null;
    const error = firstError(record.errors);
    // 상태는 메시지 id 로 맞춘다. 고객 식별자는 훅에 넘기는 값이다 — 수신과 같은 순서(번호 → BSUID).
    const recipient = (0, webhook_values_1.toWhatsAppAddress)(record.recipient_id) ?? (0, bsuid_1.toWhatsAppUserAddress)(record.recipient_user_id) ?? '';
    // 보낼 때 실은 값 그대로 돌아온다(sent · delivered · read 실측 12-18, MM API 포함). 다듬지 않는다 — 호스트가 대조한다.
    const opaque = typeof record.biz_opaque_callback_data === 'string' && record.biz_opaque_callback_data !== ''
        ? record.biz_opaque_callback_data
        : undefined;
    return {
        type: 'status_update',
        channelConversationId: recipient,
        contactIdentifier: recipient,
        status: {
            messageId: id,
            status,
            ...(error?.code !== undefined ? { errorCode: error.code } : {}),
            ...(error?.message ? { errorMessage: error.message } : {}),
            ...(opaque !== undefined ? { bizOpaqueCallbackData: opaque } : {}),
        },
    };
}
/**
 * Meta 상태 → 내부 상태. 모르는 값(`deleted` · `warning` 등)은 `null` 로 건너뛴다 — `sent` 로 접으면
 * 이미 `read` 인 메시지를 되돌린다.
 */
function mapStatus(raw) {
    switch (raw) {
        case 'sent':
            return 'sent';
        case 'delivered':
            return 'delivered';
        case 'read':
            return 'read';
        case 'failed':
            return 'failed';
        default:
            return null;
    }
}
function statusName(raw) {
    const status = raw?.status;
    return typeof status === 'string' ? status : undefined;
}
function firstError(errors) {
    const first = arrayOf(errors)[0];
    if (!first)
        return null;
    const code = typeof first.code === 'number' ? first.code : Number(first.code);
    const parts = [first.title ?? first.message, first.error_data?.details].filter((v) => typeof v === 'string' && v !== '');
    return {
        ...(Number.isFinite(code) ? { code } : {}),
        ...(parts.length > 0 ? { message: parts.join(' — ') } : {}),
    };
}
function errorCodesOf(errors) {
    return errors
        .map((e) => e?.code)
        .filter((c) => typeof c === 'number' || typeof c === 'string');
}
// ---------------------------------------------------------------------------
// 공통
// ---------------------------------------------------------------------------
function arrayOf(value) {
    return Array.isArray(value) ? value : [];
}
function nonEmpty(value) {
    return typeof value === 'string' && value.trim() !== '' ? value : null;
}
function textOf(value) {
    return value !== undefined && value !== '' ? { text: value } : {};
}
/** Meta 타임스탬프는 **초** 단위 epoch 문자열이다(밀리초로 읽으면 1970년이 된다). */
function epochSecondsToDate(value) {
    if (typeof value !== 'string' && typeof value !== 'number')
        return null;
    const seconds = Number(value);
    if (!Number.isFinite(seconds) || seconds <= 0)
        return null;
    const date = new Date(seconds * 1000);
    return Number.isNaN(date.getTime()) ? null : date;
}
//# sourceMappingURL=webhook-parser.js.map