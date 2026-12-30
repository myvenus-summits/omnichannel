"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.TwilioTemplateManager = exports.TWILIO_CONTENT_PAGE_SIZE = void 0;
exports.twilioText = twilioText;
exports.extractTwilioBody = extractTwilioBody;
exports.parseTwilioApproval = parseTwilioApproval;
exports.isTwilioAuthError = isTwilioAuthError;
const twilio_1 = __importDefault(require("twilio"));
const create_input_1 = require("./create-input");
const meta_template_name_1 = require("./meta-template-name");
const types_1 = require("./types");
/**
 * 목록 한 쪽의 크기. 주지 않으면 Twilio 가 50개씩 나눠 주는데, 쪽 경계에서 어떤 행은 두 번 오고 그만큼 다른 행이
 * 빠진다 — 총 건수는 맞아 보인다(MV-1028, 12-30 운영 실측: 147개 중 5개 누락). 최신순 정렬을 줘도 가끔 빠진다.
 * 한 쪽에 다 담기면 생기지 않는다. Twilio 상한은 1000.
 */
exports.TWILIO_CONTENT_PAGE_SIZE = 500;
/** Twilio 심사 상태 → 패키지 어휘. Twilio 문서의 값: unsubmitted · received · pending · approved · rejected · paused · disabled. */
const TWILIO_STATUS = {
    unsubmitted: 'unsubmitted',
    received: 'submitted',
    pending: 'pending',
    approved: 'approved',
    rejected: 'rejected',
    paused: 'paused',
    disabled: 'disabled',
};
/** 외부 응답 필드를 문자열로 좁힌다 — 비문자열은 빈 문자열(MW-182: 이름 없는 콘텐츠가 null 로 온다). */
function twilioText(value) {
    return typeof value === 'string' ? value : '';
}
/** Content `types` 에서 본문을 꺼낸다. `twilio/text` · `twilio/media` · 카드 어느 것이든 첫 `body`. */
function extractTwilioBody(types) {
    if (!types || typeof types !== 'object')
        return '';
    for (const value of Object.values(types)) {
        if (value && typeof value === 'object' && 'body' in value) {
            return twilioText(value.body);
        }
    }
    return '';
}
function headerImageOf(types) {
    for (const key of ['twilio/media', 'twilio/card']) {
        const media = types[key]?.media;
        if (Array.isArray(media) && typeof media[0] === 'string')
            return media[0];
    }
    return undefined;
}
function stringRecord(value) {
    if (!value || typeof value !== 'object')
        return {};
    const out = {};
    for (const [key, item] of Object.entries(value)) {
        if (item !== null && item !== undefined)
            out[key] = String(item);
    }
    return out;
}
function asRecord(value) {
    return value && typeof value === 'object' ? value : {};
}
/**
 * Twilio 심사 정보(whatsapp 객체) → 심사 상태. v1 단건(`approvalFetch`)과 v2 목록(`contentAndApprovals`)이 같은
 * 모양을 준다. 정보가 없을 때의 상태만 호출부가 정한다 — 목록은 "넣은 적 없음", 단건은 "확인 불가"(MW-184).
 * `rejection_reason` 은 snake_case 로 오지만 SDK 버전에 따라 camelCase 도 있어 둘 다 본다.
 */
function parseTwilioApproval(source, fallback) {
    const info = asRecord(source);
    const raw = twilioText(info.status);
    const category = twilioText(info.category);
    const rejectionReason = twilioText(info.rejection_reason ?? info.rejectionReason);
    return {
        status: raw ? (TWILIO_STATUS[raw.toLowerCase()] ?? 'unknown') : fallback,
        ...(raw ? { providerStatus: raw } : {}),
        ...(category ? { category } : {}),
        ...(rejectionReason ? { rejectionReason } : {}),
    };
}
function errorField(error, key) {
    const value = error?.[key];
    return typeof value === 'number' ? value : undefined;
}
function isTwilioAuthError(error) {
    return errorField(error, 'status') === 401 || errorField(error, 'code') === 20003;
}
function isTwilioNotFound(error) {
    return errorField(error, 'status') === 404 || errorField(error, 'code') === 20404;
}
function errorMessage(error) {
    const body = error?.response?.body;
    const message = twilioText(body?.message) || twilioText(error?.message);
    return message || '알 수 없는 오류';
}
/**
 * SDK 예외 → 포트 오류. TypeError · ReferenceError 는 Twilio 장애가 아니라 우리 코드 버그라 그대로 올린다 —
 * 공급사 오류로 접으면 "확인 불가"로만 보이고 몇 달씩 묻힌다(MW-184).
 */
function toPortError(error) {
    if (error instanceof types_1.TemplateManagerError)
        return error;
    if (error instanceof TypeError || error instanceof ReferenceError)
        return error;
    if (isTwilioAuthError(error)) {
        return new types_1.TemplateCredentialError('Twilio 가 자격증명을 거부했습니다', 'twilio');
    }
    return new types_1.TemplateProviderError(errorMessage(error), 'twilio', errorField(error, 'status'), errorField(error, 'code'));
}
function toTemplate(content, review) {
    const types = asRecord(content.types);
    const headerImageUrl = headerImageOf(types);
    return {
        provider: 'twilio',
        id: twilioText(content.sid),
        name: twilioText(content.friendlyName),
        language: twilioText(content.language),
        body: extractTwilioBody(types),
        variables: stringRecord(content.variables),
        ...(headerImageUrl ? { headerImageUrl } : {}),
        review,
        ...(content.dateUpdated instanceof Date ? { updatedAt: content.dateUpdated } : {}),
        raw: types,
    };
}
/** 상한이 있으면 SDK 가 그 값을 쪽 크기로도 쓴다. 없으면 쪽 크기를 직접 준다. */
function pageOf(limit) {
    return limit ? { limit } : { pageSize: exports.TWILIO_CONTENT_PAGE_SIZE };
}
class TwilioTemplateManager {
    provider = 'twilio';
    client;
    constructor(account, options = {}) {
        this.client = options.client ?? (0, twilio_1.default)(account.accountSid, account.authToken);
    }
    async list(options = {}) {
        try {
            if (options.approvedOnly) {
                const params = {
                    channelEligibility: ['whatsapp:approved'],
                    ...pageOf(options.limit),
                };
                if (options.search)
                    params.contentName = options.search;
                const contents = await this.client.content.v2.contents.list(params);
                return contents.map((content) => toTemplate(content, { status: 'approved', providerStatus: 'approved' }));
            }
            const params = pageOf(options.limit);
            if (options.search)
                params.contentName = options.search;
            const rows = await this.listNewestFirst(params);
            return rows.map((row) => {
                const approvals = asRecord(row.approvalRequests);
                // 목록에 심사 정보가 없다 = 심사를 넣은 적이 없다
                return toTemplate(row, parseTwilioApproval(approvals.whatsapp ?? approvals, 'unsubmitted'));
            });
        }
        catch (error) {
            throw toPortError(error);
        }
    }
    /**
     * MW-269: 최신 수정순. `sortByDate` 는 SDK(5.12)와 Twilio OpenAPI 에 있지만 허용값은 문서에 없다 — `DESC` 가
     * 거부되면(400) 정렬 없이 한 번 더 받는다. 정렬 하나 때문에 목록이 막히면 안 된다.
     */
    async listNewestFirst(params) {
        try {
            return await this.client.content.v2.contentAndApprovals.list({ ...params, sortByDate: 'DESC' });
        }
        catch (error) {
            if (errorField(error, 'status') !== 400)
                throw error;
            return this.client.content.v2.contentAndApprovals.list(params);
        }
    }
    async get(id) {
        try {
            const content = await this.client.content.v1.contents(id).fetch();
            return toTemplate(content, await this.getReview(id));
        }
        catch (error) {
            if (isTwilioNotFound(error))
                return null;
            throw toPortError(error);
        }
    }
    async create(input) {
        (0, create_input_1.assertCreateInput)(input, 'twilio');
        const variables = input.variables && Object.keys(input.variables).length > 0 ? { ...input.variables } : undefined;
        let content;
        try {
            content = await this.client.content.v1.contents.create({
                // Content API 는 snake_case 를 받는다. SDK 는 키를 바꾸지 않고 그대로 보내서 camelCase 면 Twilio 가 무시하고
                // 이름 없는 콘텐츠가 생긴다(MD-794 · MW-182 의 "(이름 없음)").
                friendly_name: input.name,
                language: input.language,
                ...(variables ? { variables } : {}),
                // 헤더 이미지가 있으면 twilio/media(이미지 + 본문), 없으면 twilio/text. 둘을 같이 보내지 않는다.
                types: input.headerImageUrl
                    ? { 'twilio/media': { body: input.body, media: [input.headerImageUrl] } }
                    : { 'twilio/text': { body: input.body } },
            });
        }
        catch (error) {
            throw toPortError(error);
        }
        const template = toTemplate(content, { status: 'unsubmitted' });
        if (!input.category)
            return { template, review: { outcome: 'not_requested' } };
        // 심사 자동 제출. 템플릿은 이미 만들어졌으니 여기서 실패해도 던지지 않는다 — 던지면 호스트는 "생성 실패"로 보고
        // 같은 이름으로 다시 만들어 중복이 된다. 사유를 실어 돌려주고, 다시 넣는 건 submitForReview 로 한다.
        try {
            const review = await this.submitForReview(template.id, { name: input.name, category: input.category });
            return { template: { ...template, review }, review: { outcome: 'submitted', review } };
        }
        catch (error) {
            return { template, review: { outcome: 'failed', error: errorMessage(error) } };
        }
    }
    async submitForReview(id, input) {
        try {
            // POST /Content/{sid}/ApprovalRequests/whatsapp. SDK 5.x ContentContext 에는 approvalCreate 만 있다(MW SDK 계약 스펙).
            const result = await this.client.content.v1.contents(id).approvalCreate.create({
                name: (0, meta_template_name_1.toMetaTemplateName)(input.name, id),
                category: input.category,
            });
            const raw = twilioText(result?.status) || 'pending';
            return {
                status: TWILIO_STATUS[raw.toLowerCase()] ?? 'unknown',
                providerStatus: raw,
                category: input.category,
            };
        }
        catch (error) {
            throw toPortError(error);
        }
    }
    async getReview(id) {
        try {
            // 심사 정보는 top-level 이 아니라 whatsapp 객체 안에 온다(MW-184). 응답은 왔는데 정보가 없으면 '확인 불가'.
            const approval = await this.client.content.v1.contents(id).approvalFetch().fetch();
            return parseTwilioApproval(approval?.whatsapp, 'unknown');
        }
        catch (error) {
            if (isTwilioNotFound(error))
                return { status: 'unsubmitted' };
            throw toPortError(error);
        }
    }
    async delete(id) {
        try {
            await this.client.content.v1.contents(id).remove();
            return 'deleted';
        }
        catch (error) {
            if (isTwilioNotFound(error))
                return 'absent';
            throw toPortError(error);
        }
    }
}
exports.TwilioTemplateManager = TwilioTemplateManager;
//# sourceMappingURL=twilio-template-manager.js.map