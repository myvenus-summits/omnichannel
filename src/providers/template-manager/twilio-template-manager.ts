import Twilio from 'twilio';
import type { ContentAndApprovalsListInstanceOptions } from 'twilio/lib/rest/content/v2/contentAndApprovals';
import type { ApprovalStatus } from '../../interfaces/master-template.interface';
import { assertCreateInput } from './create-input';
import { toMetaTemplateName } from './meta-template-name';
import {
  TemplateCredentialError,
  TemplateManagerError,
  TemplateProviderError,
  type CreateTemplateInput,
  type CreateTemplateResult,
  type ListTemplatesOptions,
  type ManagedTemplate,
  type SubmitForReviewInput,
  type TemplateManager,
  type TemplateReview,
  type TwilioTemplateAccount,
} from './types';

/**
 * Twilio Content API 구현. MW `wa-template.service.ts`(수정이 다 든 사본)를 옮겼다 — snake_case 이름(MD-794) ·
 * 이름 없는 콘텐츠(MW-182) · 심사 정보 위치(MW-184) · 인증 거부(MW-208 · MW-214) · 최신순(MW-269) · 헤더 이미지와
 * 심사 자동 제출(MW-203). 어느 병원 계정을 쓸지(글로벌 폴백 여부)는 호스트가 정해 넘긴다.
 */

export type TwilioClient = ReturnType<typeof Twilio>;

/**
 * 목록 한 쪽의 크기. 주지 않으면 Twilio 가 50개씩 나눠 주는데, 쪽 경계에서 어떤 행은 두 번 오고 그만큼 다른 행이
 * 빠진다 — 총 건수는 맞아 보인다(MV-1028, 12-30 운영 실측: 147개 중 5개 누락). 최신순 정렬을 줘도 가끔 빠진다.
 * 한 쪽에 다 담기면 생기지 않는다. Twilio 상한은 1000.
 */
export const TWILIO_CONTENT_PAGE_SIZE = 500;

/** Twilio 심사 상태 → 패키지 어휘. Twilio 문서의 값: unsubmitted · received · pending · approved · rejected · paused · disabled. */
const TWILIO_STATUS: Record<string, ApprovalStatus> = {
  unsubmitted: 'unsubmitted',
  received: 'submitted',
  pending: 'pending',
  approved: 'approved',
  rejected: 'rejected',
  paused: 'paused',
  disabled: 'disabled',
};

/** 외부 응답 필드를 문자열로 좁힌다 — 비문자열은 빈 문자열(MW-182: 이름 없는 콘텐츠가 null 로 온다). */
export function twilioText(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/** Content `types` 에서 본문을 꺼낸다. `twilio/text` · `twilio/media` · 카드 어느 것이든 첫 `body`. */
export function extractTwilioBody(types: unknown): string {
  if (!types || typeof types !== 'object') return '';
  for (const value of Object.values(types)) {
    if (value && typeof value === 'object' && 'body' in value) {
      return twilioText((value as { body: unknown }).body);
    }
  }
  return '';
}

function headerImageOf(types: Record<string, unknown>): string | undefined {
  for (const key of ['twilio/media', 'twilio/card']) {
    const media = (types[key] as { media?: unknown } | undefined)?.media;
    if (Array.isArray(media) && typeof media[0] === 'string') return media[0];
  }
  return undefined;
}

function stringRecord(value: unknown): Record<string, string> {
  if (!value || typeof value !== 'object') return {};
  const out: Record<string, string> = {};
  for (const [key, item] of Object.entries(value)) {
    if (item !== null && item !== undefined) out[key] = String(item);
  }
  return out;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
}

/**
 * Twilio 심사 정보(whatsapp 객체) → 심사 상태. v1 단건(`approvalFetch`)과 v2 목록(`contentAndApprovals`)이 같은
 * 모양을 준다. 정보가 없을 때의 상태만 호출부가 정한다 — 목록은 "넣은 적 없음", 단건은 "확인 불가"(MW-184).
 * `rejection_reason` 은 snake_case 로 오지만 SDK 버전에 따라 camelCase 도 있어 둘 다 본다.
 */
export function parseTwilioApproval(source: unknown, fallback: ApprovalStatus): TemplateReview {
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

function errorField(error: unknown, key: 'status' | 'code'): number | undefined {
  const value = (error as Record<string, unknown> | null)?.[key];
  return typeof value === 'number' ? value : undefined;
}

export function isTwilioAuthError(error: unknown): boolean {
  return errorField(error, 'status') === 401 || errorField(error, 'code') === 20003;
}

function isTwilioNotFound(error: unknown): boolean {
  return errorField(error, 'status') === 404 || errorField(error, 'code') === 20404;
}

function errorMessage(error: unknown): string {
  const body = (error as { response?: { body?: { message?: unknown } } } | null)?.response?.body;
  const message = twilioText(body?.message) || twilioText((error as { message?: unknown } | null)?.message);
  return message || '알 수 없는 오류';
}

/**
 * SDK 예외 → 포트 오류. TypeError · ReferenceError 는 Twilio 장애가 아니라 우리 코드 버그라 그대로 올린다 —
 * 공급사 오류로 접으면 "확인 불가"로만 보이고 몇 달씩 묻힌다(MW-184).
 */
function toPortError(error: unknown): Error {
  if (error instanceof TemplateManagerError) return error;
  if (error instanceof TypeError || error instanceof ReferenceError) return error;
  if (isTwilioAuthError(error)) {
    return new TemplateCredentialError('Twilio 가 자격증명을 거부했습니다', 'twilio');
  }
  return new TemplateProviderError(
    errorMessage(error),
    'twilio',
    errorField(error, 'status'),
    errorField(error, 'code'),
  );
}

interface TwilioContentLike {
  sid?: unknown;
  friendlyName?: unknown;
  language?: unknown;
  variables?: unknown;
  types?: unknown;
  dateUpdated?: unknown;
  approvalRequests?: unknown;
}

function toTemplate(content: TwilioContentLike, review: TemplateReview): ManagedTemplate {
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
function pageOf(limit: number | undefined): { limit: number } | { pageSize: number } {
  return limit ? { limit } : { pageSize: TWILIO_CONTENT_PAGE_SIZE };
}

export class TwilioTemplateManager implements TemplateManager {
  readonly provider = 'twilio' as const;
  private readonly client: TwilioClient;

  constructor(account: TwilioTemplateAccount, options: { client?: TwilioClient } = {}) {
    this.client = options.client ?? Twilio(account.accountSid, account.authToken);
  }

  async list(options: ListTemplatesOptions = {}): Promise<ManagedTemplate[]> {
    try {
      if (options.approvedOnly) {
        const params: Record<string, unknown> = {
          channelEligibility: ['whatsapp:approved'],
          ...pageOf(options.limit),
        };
        if (options.search) params.contentName = options.search;
        const contents = await this.client.content.v2.contents.list(params);
        return contents.map((content) =>
          toTemplate(content, { status: 'approved', providerStatus: 'approved' }),
        );
      }

      const params: ContentAndApprovalsListInstanceOptions = pageOf(options.limit);
      if (options.search) params.contentName = options.search;
      const rows = await this.listNewestFirst(params);
      return rows.map((row) => {
        const approvals = asRecord(row.approvalRequests);
        // 목록에 심사 정보가 없다 = 심사를 넣은 적이 없다
        return toTemplate(row, parseTwilioApproval(approvals.whatsapp ?? approvals, 'unsubmitted'));
      });
    } catch (error) {
      throw toPortError(error);
    }
  }

  /**
   * MW-269: 최신 수정순. `sortByDate` 는 SDK(5.12)와 Twilio OpenAPI 에 있지만 허용값은 문서에 없다 — `DESC` 가
   * 거부되면(400) 정렬 없이 한 번 더 받는다. 정렬 하나 때문에 목록이 막히면 안 된다.
   */
  private async listNewestFirst(
    params: ContentAndApprovalsListInstanceOptions,
  ): Promise<TwilioContentLike[]> {
    try {
      return await this.client.content.v2.contentAndApprovals.list({ ...params, sortByDate: 'DESC' });
    } catch (error) {
      if (errorField(error, 'status') !== 400) throw error;
      return this.client.content.v2.contentAndApprovals.list(params);
    }
  }

  async get(id: string): Promise<ManagedTemplate | null> {
    try {
      const content = await this.client.content.v1.contents(id).fetch();
      return toTemplate(content, await this.getReview(id));
    } catch (error) {
      if (isTwilioNotFound(error)) return null;
      throw toPortError(error);
    }
  }

  async create(input: CreateTemplateInput): Promise<CreateTemplateResult> {
    assertCreateInput(input, 'twilio');
    const variables = input.variables && Object.keys(input.variables).length > 0 ? { ...input.variables } : undefined;

    let content: TwilioContentLike;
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
      } as unknown as Parameters<TwilioClient['content']['v1']['contents']['create']>[0]);
    } catch (error) {
      throw toPortError(error);
    }

    const template = toTemplate(content, { status: 'unsubmitted' });
    if (!input.category) return { template, review: { outcome: 'not_requested' } };

    // 심사 자동 제출. 템플릿은 이미 만들어졌으니 여기서 실패해도 던지지 않는다 — 던지면 호스트는 "생성 실패"로 보고
    // 같은 이름으로 다시 만들어 중복이 된다. 사유를 실어 돌려주고, 다시 넣는 건 submitForReview 로 한다.
    try {
      const review = await this.submitForReview(template.id, { name: input.name, category: input.category });
      return { template: { ...template, review }, review: { outcome: 'submitted', review } };
    } catch (error) {
      return { template, review: { outcome: 'failed', error: errorMessage(error) } };
    }
  }

  async submitForReview(id: string, input: SubmitForReviewInput): Promise<TemplateReview> {
    try {
      // POST /Content/{sid}/ApprovalRequests/whatsapp. SDK 5.x ContentContext 에는 approvalCreate 만 있다(MW SDK 계약 스펙).
      const result = await this.client.content.v1.contents(id).approvalCreate.create({
        name: toMetaTemplateName(input.name, id),
        category: input.category,
      });
      const raw = twilioText((result as { status?: unknown } | null)?.status) || 'pending';
      return {
        status: TWILIO_STATUS[raw.toLowerCase()] ?? 'unknown',
        providerStatus: raw,
        category: input.category,
      };
    } catch (error) {
      throw toPortError(error);
    }
  }

  async getReview(id: string): Promise<TemplateReview> {
    try {
      // 심사 정보는 top-level 이 아니라 whatsapp 객체 안에 온다(MW-184). 응답은 왔는데 정보가 없으면 '확인 불가'.
      const approval = await this.client.content.v1.contents(id).approvalFetch().fetch();
      return parseTwilioApproval((approval as { whatsapp?: unknown } | null)?.whatsapp, 'unknown');
    } catch (error) {
      if (isTwilioNotFound(error)) return { status: 'unsubmitted' };
      throw toPortError(error);
    }
  }

  async delete(id: string): Promise<'deleted' | 'absent'> {
    try {
      await this.client.content.v1.contents(id).remove();
      return 'deleted';
    } catch (error) {
      if (isTwilioNotFound(error)) return 'absent';
      throw toPortError(error);
    }
  }
}
