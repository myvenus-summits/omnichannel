import { callGraph, graphRoot, type GraphResponse } from './graph';
import type { WhatsAppCloudTemplate } from './send';
import {
  buildCloudTemplateFromTwilioContent,
  findCloudTemplateForContent,
  type CloudTemplateDefinition,
  type TwilioContentDefinition,
} from './template-mapping';

/**
 * Twilio 에서 옮겨 온 템플릿용 `whatsappCloudTemplateResolver`. 호스트는 지금처럼 ContentSid 를 넘기고, 이 resolver 가
 * 그 채널의 Twilio Content 정의와 Cloud 메시징 계정의 템플릿 목록을 읽어 Cloud 템플릿으로 바꾼다. 3사 DB 에 대응표를
 * 두지 않는다(AXRND-188 12-10 결정). 규칙과 실측 근거는 `template-mapping.ts` 머리 주석.
 *
 * Twilio 계정이 살아 있는 동안(P5 전)만 쓴다 — Twilio 를 닫기 전에 호스트의 템플릿 참조를 Cloud 이름으로 바꾼다.
 */

export interface TemplateResolverCredentials {
  /** 그 채널의 Twilio 계정. Content 정의(본문 · 버튼의 변수 자리)를 여기서 읽는다. */
  twilio?: { accountSid: string; authToken: string } | null;
  /** 그 채널의 Cloud 메시징 계정. 템플릿 목록을 여기서 읽는다. */
  whatsappCloud?: {
    accessToken?: string;
    messagingAccountId?: string;
    graphApiVersion?: string;
  } | null;
}

export interface TemplateResolverContext {
  channelConfigId: number | null;
  clinicId: number | null;
}

export interface TwilioMigratedTemplateResolverOptions {
  /** 채널의 자격증명. `channelCredentialsResolver` 를 감싸 넘기면 된다(`channelConfigId` 가 null 이면 호스트가 정한다). */
  getCredentials: (
    context: TemplateResolverContext,
  ) => Promise<TemplateResolverCredentials | null> | TemplateResolverCredentials | null;
  /** 목록 캐시 수명. @default 10분 */
  cacheTtlMs?: number;
  /**
   * 캐시에 없는 ContentSid · 템플릿이 오면, 캐시가 이만큼 묵었을 때 한 번 더 읽는다(방금 만든 템플릿).
   * @default 1분
   */
  missRefreshMs?: number;
  /** 대응을 못 만들었을 때(→ 발송하지 않음). 고객 정보는 싣지 않는다 — ContentSid · 템플릿 이름 · 사유만. */
  onMiss?: (info: { templateId: string; context: TemplateResolverContext; reason: string }) => void;
  fetchImpl?: typeof fetch;
  now?: () => number;
}

const DEFAULT_TTL_MS = 10 * 60_000;
const DEFAULT_MISS_REFRESH_MS = 60_000;
const TWILIO_TIMEOUT_MS = 10_000;
/** 페이지 상한 — 응답이 끝없이 next 를 주는 경우의 안전판. 실계정은 Twilio 1쪽(500) · Meta 2쪽(100) 수준이다. */
const MAX_PAGES = 20;
const TWILIO_CONTENT_URL = 'https://content.twilio.com/v2/ContentAndApprovals?PageSize=500';

interface CacheEntry<T> {
  at: number;
  value: T;
}

/** 키별 목록 캐시. 같은 키를 동시에 읽으면 한 번만 부른다. 새로 읽다 실패하면 묵은 값을 쓴다. */
class ListCache<T> {
  private readonly entries = new Map<string, CacheEntry<T>>();
  private readonly inflight = new Map<string, Promise<T>>();

  constructor(private readonly now: () => number) {}

  async get(key: string, maxAgeMs: number, load: () => Promise<T>): Promise<T> {
    const entry = this.entries.get(key);
    if (entry && this.now() - entry.at < maxAgeMs) return entry.value;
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
    } catch (error) {
      if (entry) return entry.value;
      throw error;
    }
  }

  ageMs(key: string): number {
    const entry = this.entries.get(key);
    return entry ? this.now() - entry.at : Number.POSITIVE_INFINITY;
  }
}

interface TwilioContentRow {
  sid?: string;
  language?: string;
  types?: Record<string, unknown>;
  approval_requests?: { name?: string; status?: string } | null;
}

async function fetchTwilioContents(
  twilio: { accountSid: string; authToken: string },
  fetchImpl: typeof fetch,
): Promise<Map<string, TwilioContentDefinition>> {
  const auth = Buffer.from(`${twilio.accountSid}:${twilio.authToken}`).toString('base64');
  const result = new Map<string, TwilioContentDefinition>();
  let url: string | null = TWILIO_CONTENT_URL;
  for (let page = 0; url && page < MAX_PAGES; page++) {
    const response = await fetchImpl(url, {
      headers: { authorization: `Basic ${auth}` },
      signal: AbortSignal.timeout(TWILIO_TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`Twilio Content 목록 조회 실패(HTTP ${response.status})`);
    const body = (await response.json()) as {
      contents?: TwilioContentRow[];
      meta?: { next_page_url?: string | null };
    };
    for (const row of body.contents ?? []) {
      if (!row.sid) continue;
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

interface CloudTemplatePage {
  data?: CloudTemplateDefinition[];
  paging?: { next?: string };
}

async function fetchCloudTemplates(
  account: { accessToken: string; messagingAccountId: string; graphApiVersion?: string },
  fetchImpl: typeof fetch,
): Promise<CloudTemplateDefinition[]> {
  const fields = 'name,language,status,category,parameter_format,components';
  let url: string | null =
    `${graphRoot(account.graphApiVersion)}/${encodeURIComponent(account.messagingAccountId)}` +
    `/message_templates?fields=${fields}&limit=100`;
  // 이름 + 언어는 메시징 계정 안에서 하나뿐이다 — 쪽이 겹쳐 와도 한 번만 담는다(겹치면 '하나로 안 정해짐'이 된다).
  const result = new Map<string, CloudTemplateDefinition>();
  for (let page = 0; url && page < MAX_PAGES; page++) {
    const response: GraphResponse<CloudTemplatePage> = await callGraph<CloudTemplatePage>(
      url,
      { accessToken: account.accessToken },
      fetchImpl,
    );
    if (!response.ok || !response.body) {
      throw new Error(
        `Cloud 템플릿 목록 조회 실패(HTTP ${response.httpStatus}${response.error?.code ? ` · code ${response.error.code}` : ''})`,
      );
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
export function createTwilioMigratedTemplateResolver(
  options: TwilioMigratedTemplateResolverOptions,
): (
  templateId: string,
  variables: Readonly<Record<string, string>>,
  context: TemplateResolverContext,
) => Promise<WhatsAppCloudTemplate | null> {
  const now = options.now ?? Date.now;
  const fetchImpl = options.fetchImpl ?? fetch;
  const ttl = options.cacheTtlMs ?? DEFAULT_TTL_MS;
  const missRefresh = options.missRefreshMs ?? DEFAULT_MISS_REFRESH_MS;
  const twilioCache = new ListCache<Map<string, TwilioContentDefinition>>(now);
  const cloudCache = new ListCache<CloudTemplateDefinition[]>(now);

  const miss = (templateId: string, context: TemplateResolverContext, reason: string) => {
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
    if (!content) return miss(templateId, context, 'Twilio 계정에 그 ContentSid 가 없다');

    const cloudKey = `${cloud.graphApiVersion ?? ''}|${cloud.messagingAccountId}`;
    const account = {
      accessToken: cloud.accessToken,
      messagingAccountId: cloud.messagingAccountId,
      graphApiVersion: cloud.graphApiVersion,
    };
    const loadCloud = () => fetchCloudTemplates(account, fetchImpl);
    let templates = await cloudCache.get(cloudKey, ttl, loadCloud);
    let match = findCloudTemplateForContent(content, templates);
    if (!match.template && cloudCache.ageMs(cloudKey) >= missRefresh) {
      templates = await cloudCache.get(cloudKey, 0, loadCloud);
      match = findCloudTemplateForContent(content, templates);
    }
    if (!match.template) {
      return miss(
        templateId,
        context,
        match.reason === 'ambiguous_approval_name'
          ? `Cloud 템플릿이 하나로 정해지지 않는다(심사 이름 ${content.approvalName ?? '-'})`
          : `Cloud 메시징 계정에 대응 템플릿이 없다(심사 이름 ${content.approvalName ?? '-'})`,
      );
    }

    const built = buildCloudTemplateFromTwilioContent(content, match.template, variables);
    if (!built.ok) return miss(templateId, context, `${match.template.name}: ${built.reason}`);
    return built.template;
  };
}
