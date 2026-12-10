"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.createTwilioMigratedTemplateResolver = createTwilioMigratedTemplateResolver;
const graph_1 = require("./graph");
const template_mapping_1 = require("./template-mapping");
const DEFAULT_TTL_MS = 10 * 60_000;
const DEFAULT_MISS_REFRESH_MS = 60_000;
const TWILIO_TIMEOUT_MS = 10_000;
/** 페이지 상한 — 응답이 끝없이 next 를 주는 경우의 안전판. 실계정은 Twilio 1쪽(500) · Meta 2쪽(100) 수준이다. */
const MAX_PAGES = 20;
const TWILIO_CONTENT_URL = 'https://content.twilio.com/v2/ContentAndApprovals?PageSize=500';
/** 키별 목록 캐시. 같은 키를 동시에 읽으면 한 번만 부른다. 새로 읽다 실패하면 묵은 값을 쓴다. */
class ListCache {
    now;
    entries = new Map();
    inflight = new Map();
    constructor(now) {
        this.now = now;
    }
    async get(key, maxAgeMs, load) {
        const entry = this.entries.get(key);
        if (entry && this.now() - entry.at < maxAgeMs)
            return entry.value;
        let pending = this.inflight.get(key);
        if (!pending) {
            pending = load()
                .then((value) => {
                this.entries.set(key, { at: this.now(), value });
                return value;
            })
                .finally(() => this.inflight.delete(key));
            this.inflight.set(key, pending);
        }
        try {
            return await pending;
        }
        catch (error) {
            if (entry)
                return entry.value;
            throw error;
        }
    }
    ageMs(key) {
        const entry = this.entries.get(key);
        return entry ? this.now() - entry.at : Number.POSITIVE_INFINITY;
    }
}
async function fetchTwilioContents(twilio, fetchImpl) {
    const auth = Buffer.from(`${twilio.accountSid}:${twilio.authToken}`).toString('base64');
    const result = new Map();
    let url = TWILIO_CONTENT_URL;
    for (let page = 0; url && page < MAX_PAGES; page++) {
        const response = await fetchImpl(url, {
            headers: { authorization: `Basic ${auth}` },
            signal: AbortSignal.timeout(TWILIO_TIMEOUT_MS),
        });
        if (!response.ok)
            throw new Error(`Twilio Content 목록 조회 실패(HTTP ${response.status})`);
        const body = (await response.json());
        for (const row of body.contents ?? []) {
            if (!row.sid)
                continue;
            result.set(row.sid, {
                sid: row.sid,
                language: row.language ?? '',
                approvalName: row.approval_requests?.name || null,
                types: row.types ?? {},
            });
        }
        url = body.meta?.next_page_url || null;
    }
    return result;
}
async function fetchCloudTemplates(account, fetchImpl) {
    const fields = 'name,language,status,category,parameter_format,components';
    let url = `${(0, graph_1.graphRoot)(account.graphApiVersion)}/${encodeURIComponent(account.messagingAccountId)}` +
        `/message_templates?fields=${fields}&limit=100`;
    // 이름 + 언어는 메시징 계정 안에서 하나뿐이다 — 쪽이 겹쳐 와도 한 번만 담는다(겹치면 '하나로 안 정해짐'이 된다).
    const result = new Map();
    for (let page = 0; url && page < MAX_PAGES; page++) {
        const response = await (0, graph_1.callGraph)(url, { accessToken: account.accessToken }, fetchImpl);
        if (!response.ok || !response.body) {
            throw new Error(`Cloud 템플릿 목록 조회 실패(HTTP ${response.httpStatus}${response.error?.code ? ` · code ${response.error.code}` : ''})`);
        }
        for (const template of response.body.data ?? []) {
            result.set(`${template.name}|${template.language}`, template);
        }
        url = response.body.paging?.next ?? null;
    }
    return [...result.values()];
}
/**
 * `whatsappCloudTemplateResolver` 로 넘길 함수를 만든다.
 *
 * - 대응이 없으면 `null`(패키지가 발송을 거부한다) + `onMiss`.
 * - 목록을 읽지 못하면(네트워크 · 자격증명) 예외 — "대응 없음"과 구분해 호스트가 다시 시도할 수 있게 한다.
 *   읽어 둔 목록이 있으면 묵은 목록으로 계속한다.
 */
function createTwilioMigratedTemplateResolver(options) {
    const now = options.now ?? Date.now;
    const fetchImpl = options.fetchImpl ?? fetch;
    const ttl = options.cacheTtlMs ?? DEFAULT_TTL_MS;
    const missRefresh = options.missRefreshMs ?? DEFAULT_MISS_REFRESH_MS;
    const twilioCache = new ListCache(now);
    const cloudCache = new ListCache(now);
    const miss = (templateId, context, reason) => {
        options.onMiss?.({ templateId, context, reason });
        return null;
    };
    return async (templateId, variables, context) => {
        const credentials = await options.getCredentials(context);
        const twilio = credentials?.twilio;
        const cloud = credentials?.whatsappCloud;
        if (!twilio?.accountSid || !twilio.authToken) {
            return miss(templateId, context, 'Twilio 자격증명이 없다(Content 정의를 읽을 수 없다)');
        }
        if (!cloud?.accessToken || !cloud.messagingAccountId) {
            return miss(templateId, context, 'Cloud 토큰 또는 messagingAccountId 가 없다');
        }
        const twilioKey = twilio.accountSid;
        const loadTwilio = () => fetchTwilioContents(twilio, fetchImpl);
        let contents = await twilioCache.get(twilioKey, ttl, loadTwilio);
        if (!contents.has(templateId) && twilioCache.ageMs(twilioKey) >= missRefresh) {
            contents = await twilioCache.get(twilioKey, 0, loadTwilio);
        }
        const content = contents.get(templateId);
        if (!content)
            return miss(templateId, context, 'Twilio 계정에 그 ContentSid 가 없다');
        const cloudKey = `${cloud.graphApiVersion ?? ''}|${cloud.messagingAccountId}`;
        const account = {
            accessToken: cloud.accessToken,
            messagingAccountId: cloud.messagingAccountId,
            graphApiVersion: cloud.graphApiVersion,
        };
        const loadCloud = () => fetchCloudTemplates(account, fetchImpl);
        let templates = await cloudCache.get(cloudKey, ttl, loadCloud);
        let match = (0, template_mapping_1.findCloudTemplateForContent)(content, templates);
        if (!match.template && cloudCache.ageMs(cloudKey) >= missRefresh) {
            templates = await cloudCache.get(cloudKey, 0, loadCloud);
            match = (0, template_mapping_1.findCloudTemplateForContent)(content, templates);
        }
        if (!match.template) {
            return miss(templateId, context, match.reason === 'ambiguous_approval_name'
                ? `Cloud 템플릿이 하나로 정해지지 않는다(심사 이름 ${content.approvalName ?? '-'})`
                : `Cloud 메시징 계정에 대응 템플릿이 없다(심사 이름 ${content.approvalName ?? '-'})`);
        }
        const built = (0, template_mapping_1.buildCloudTemplateFromTwilioContent)(content, match.template, variables);
        if (!built.ok)
            return miss(templateId, context, `${match.template.name}: ${built.reason}`);
        return built.template;
    };
}
//# sourceMappingURL=template-resolver.js.map