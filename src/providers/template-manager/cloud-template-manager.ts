import type { ApprovalStatus } from '../../interfaces/master-template.interface';
import {
  callGraph,
  formatGraphError,
  graphRoot,
  type GraphError,
  type GraphResponse,
} from '../whatsapp-cloud/graph';
import { fetchTemplateImage, uploadTemplateMedia } from '../whatsapp-cloud/template-upload';
import { assertCreateInput } from './create-input';
import { toMetaTemplateName } from './meta-template-name';
import {
  TemplateCredentialError,
  TemplateInputError,
  TemplateProviderError,
  type CreateTemplateInput,
  type CreateTemplateResult,
  type ListTemplatesOptions,
  type ManagedTemplate,
  type TemplateManager,
  type TemplateReview,
  type WhatsAppCloudTemplateAccount,
} from './types';

/**
 * WhatsApp Cloud API(`/{메시징 계정}/message_templates`) 구현.
 *
 * - 생성이 곧 심사 제출이다(문서: "Templates are automatically reviewed upon creation"). 그래서 `category` 가 필수이고
 *   `submitForReview` 는 지금 상태만 돌려준다.
 * - 단건 조회 · 상태 · 삭제도 **이 메시징 계정의 목록에서** 찾는다. 시스템 사용자 토큰 하나가 포트폴리오의 여러
 *   병원 메시징 계정에 닿기 때문에, id 로 바로 읽으면(`GET /{template-id}`) 다른 병원 템플릿도 읽히고 지워진다.
 *   계정당 템플릿은 수백 개라 목록 1~3쪽이다.
 * - 삭제는 이름 + `hsm_id` 로 한다. 이름만 주면 같은 이름의 다른 언어까지 지워진다(문서).
 *
 * 12-10 실응답(읽기): 필드 `rejected_reason` 은 승인 템플릿에서 `"NONE"` · 없는 id 는 400 code 100 subcode 33 ·
 * 잘못된 토큰은 401 code 190 · 본문 예시는 `example.body_text: [[…]]`.
 * 12-10 실호출(쓰기, MyVenus Test 메시징 계정): 메시징 계정 id 로 `POST message_templates` 가 된다(이미지 헤더 ·
 * PENDING). ★삭제는 토큰의 시스템 사용자가 **그 메시징 계정에 Full access(`MANAGE`)로 배정**돼 있어야 한다 — 관리자
 * 시스템 사용자라도 배정이 없으면 생성은 되고 `DELETE` 만 400 code 100 "Need permission on either WhatsApp Business
 * Account or owner/shared business" 였다. 배정 뒤 같은 호출이 `deleted` → 재조회 없음 → 재삭제 `absent`. 삭제 실패는
 * `TemplateProviderError` 로 올린다(호스트가 기록만 지우면 Meta 에 템플릿이 남는다).
 */

const TEMPLATE_FIELDS = 'id,name,language,status,category,parameter_format,components,rejected_reason';
/** 쪽 상한 — 응답이 끝없이 next 를 주는 경우의 안전판(100 × 20). */
const MAX_PAGES = 20;

const CLOUD_STATUS: Record<string, ApprovalStatus> = {
  APPROVED: 'approved',
  PENDING: 'pending',
  IN_APPEAL: 'pending',
  REJECTED: 'rejected',
  PAUSED: 'paused',
  DISABLED: 'disabled',
  PENDING_DELETION: 'deleted',
  DELETED: 'deleted',
};

interface CloudComponent {
  type?: string;
  format?: string;
  text?: string;
  example?: {
    body_text?: unknown;
    body_text_named_params?: unknown;
    header_handle?: unknown;
  };
  [key: string]: unknown;
}

interface CloudTemplateNode {
  id?: unknown;
  name?: unknown;
  language?: unknown;
  status?: unknown;
  category?: unknown;
  parameter_format?: unknown;
  components?: unknown;
  rejected_reason?: unknown;
}

interface CloudTemplatePage {
  data?: CloudTemplateNode[];
  paging?: { next?: string };
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function exampleVariables(body: CloudComponent | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  const positional = body?.example?.body_text;
  if (Array.isArray(positional) && Array.isArray(positional[0])) {
    positional[0].forEach((value: unknown, index: number) => {
      out[String(index + 1)] = String(value);
    });
  }
  const named = body?.example?.body_text_named_params;
  if (Array.isArray(named)) {
    for (const item of named as Array<{ param_name?: unknown; example?: unknown }>) {
      const key = text(item?.param_name);
      if (key) out[key] = String(item?.example ?? '');
    }
  }
  return out;
}

function toReview(status: string, category?: string, rejectedReason?: string): TemplateReview {
  return {
    status: status ? (CLOUD_STATUS[status.toUpperCase()] ?? 'unknown') : 'unknown',
    ...(status ? { providerStatus: status } : {}),
    ...(category ? { category } : {}),
    ...(rejectedReason && rejectedReason !== 'NONE' ? { rejectionReason: rejectedReason } : {}),
  };
}

function toTemplate(node: CloudTemplateNode): ManagedTemplate {
  const components = (Array.isArray(node.components) ? node.components : []) as CloudComponent[];
  const body = components.find((component) => component.type === 'BODY');
  const header = components.find((component) => component.type === 'HEADER');
  const handle = header?.format === 'IMAGE' && Array.isArray(header.example?.header_handle)
    ? text(header.example?.header_handle[0])
    : '';
  return {
    provider: 'whatsapp_cloud',
    id: text(node.id),
    name: text(node.name),
    language: text(node.language),
    body: text(body?.text),
    variables: exampleVariables(body),
    ...(handle.startsWith('https://') ? { headerImageUrl: handle } : {}),
    review: toReview(text(node.status), text(node.category), text(node.rejected_reason)),
    raw: { components, parameter_format: node.parameter_format ?? null },
  };
}

/** 본문의 위치 변수 번호(중복 없이 오름차순). `{{1}}` 처럼 공백 없는 표기만 — Meta 도 그 표기만 받는다. */
function bodyPlaceholders(body: string): string[] {
  const numbers = new Set<number>();
  for (const match of body.matchAll(/\{\{(\d+)\}\}/g)) numbers.add(Number(match[1]));
  return [...numbers].sort((a, b) => a - b).map(String);
}

function isMissing(response: GraphResponse<unknown>): boolean {
  return (
    response.httpStatus === 404 ||
    (response.error?.code === 100 && response.error?.error_subcode === 33)
  );
}

function describeGraphError(error: GraphError | null): string {
  if (error?.error_user_msg) {
    const title = error.error_user_title ? `${error.error_user_title}: ` : '';
    return `${error.code !== undefined ? `[${error.code}] ` : ''}${title}${error.error_user_msg}`;
  }
  return formatGraphError(error);
}

export class WhatsAppCloudTemplateManager implements TemplateManager {
  readonly provider = 'whatsapp_cloud' as const;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;
  private readonly maxImageBytes?: number;

  constructor(
    private readonly account: WhatsAppCloudTemplateAccount,
    options: { fetchImpl?: typeof fetch; now?: () => number; maxImageBytes?: number } = {},
  ) {
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.now = options.now ?? Date.now;
    this.maxImageBytes = options.maxImageBytes;
  }

  private get root(): string {
    return graphRoot(this.account.graphApiVersion);
  }

  private get templatesUrl(): string {
    return `${this.root}/${encodeURIComponent(this.account.messagingAccountId)}/message_templates`;
  }

  private toError(response: GraphResponse<unknown>, what: string): Error {
    const code = response.error?.code;
    if (response.httpStatus === 401 || code === 190 || code === 102) {
      return new TemplateCredentialError(`Meta 가 자격증명을 거부했습니다(${what})`, 'whatsapp_cloud');
    }
    return new TemplateProviderError(
      describeGraphError(response.error),
      'whatsapp_cloud',
      response.httpStatus || undefined,
      code,
    );
  }

  async list(options: ListTemplatesOptions = {}): Promise<ManagedTemplate[]> {
    const filtered = !!options.search || !!options.approvedOnly;
    const templates: ManagedTemplate[] = [];
    let url: string | null = `${this.templatesUrl}?fields=${TEMPLATE_FIELDS}&limit=100`;
    for (let page = 0; url && page < MAX_PAGES; page++) {
      const response: GraphResponse<CloudTemplatePage> = await callGraph<CloudTemplatePage>(
        url,
        { accessToken: this.account.accessToken },
        this.fetchImpl,
      );
      if (!response.ok || !response.body) throw this.toError(response, '템플릿 목록 조회');
      for (const node of response.body.data ?? []) templates.push(toTemplate(node));
      if (!filtered && options.limit && templates.length >= options.limit) break;
      url = response.body.paging?.next ?? null;
    }

    const search = options.search?.toLowerCase();
    const result = templates.filter(
      (template) =>
        (!options.approvedOnly || template.review.status === 'approved') &&
        (!search || template.name.toLowerCase().includes(search)),
    );
    return options.limit ? result.slice(0, options.limit) : result;
  }

  async get(id: string): Promise<ManagedTemplate | null> {
    if (!id) return null;
    const templates = await this.list();
    return templates.find((template) => template.id === id) ?? null;
  }

  async create(input: CreateTemplateInput): Promise<CreateTemplateResult> {
    assertCreateInput(input, 'whatsapp_cloud');
    if (!input.category) {
      throw new TemplateInputError(
        'Cloud API 는 생성이 곧 심사 제출이라 category 가 있어야 합니다',
        'whatsapp_cloud',
      );
    }
    const placeholders = bodyPlaceholders(input.body);
    const missing = placeholders.filter((key) => !input.variables?.[key]?.trim());
    if (missing.length > 0) {
      throw new TemplateInputError(
        `본문 변수 ${missing.map((key) => `{{${key}}}`).join(' ')} 의 예시 값이 없습니다 — Meta 심사에 필요합니다`,
        'whatsapp_cloud',
      );
    }

    const components: CloudComponent[] = [];
    if (input.headerImageUrl) {
      components.push({
        type: 'HEADER',
        format: 'IMAGE',
        example: { header_handle: [await this.uploadHeaderImage(input.headerImageUrl)] },
      });
    }
    const examples = placeholders.map((key) => input.variables?.[key] ?? '');
    components.push({
      type: 'BODY',
      text: input.body,
      ...(examples.length > 0 ? { example: { body_text: [examples] } } : {}),
    });

    const name = toMetaTemplateName(input.name, this.now().toString(36));
    const response = await callGraph<{ id?: unknown; status?: unknown; category?: unknown }>(
      this.templatesUrl,
      {
        method: 'POST',
        accessToken: this.account.accessToken,
        body: {
          name,
          language: input.language,
          category: input.category,
          components,
          // 생략하면 Meta 는 분류를 바꾸지 않고 틀리면 거부한다(문서). 켜는 건 호스트가 고른다.
          ...(input.allowCategoryChange ? { allow_category_change: true } : {}),
        },
      },
      this.fetchImpl,
    );
    const id = text(response.body?.id);
    if (!response.ok || !id) throw this.toError(response, '템플릿 생성');

    const review = toReview(text(response.body?.status), text(response.body?.category));
    const template: ManagedTemplate = {
      provider: 'whatsapp_cloud',
      id,
      name,
      language: input.language,
      body: input.body,
      variables: Object.fromEntries(placeholders.map((key, index) => [key, examples[index]])),
      ...(input.headerImageUrl ? { headerImageUrl: input.headerImageUrl } : {}),
      review,
      raw: { components, parameter_format: 'POSITIONAL' },
    };
    return { template, review: { outcome: 'submitted', review } };
  }

  private async uploadHeaderImage(url: string): Promise<string> {
    if (!this.account.appId) {
      throw new TemplateInputError(
        '헤더 이미지를 올리려면 appId(Resumable Upload API 의 앱)가 있어야 합니다',
        'whatsapp_cloud',
      );
    }
    const fetched = await fetchTemplateImage(url, {
      fetchImpl: this.fetchImpl,
      ...(this.maxImageBytes ? { maxBytes: this.maxImageBytes } : {}),
    });
    if (!fetched.ok) throw new TemplateInputError(fetched.reason, 'whatsapp_cloud');

    const uploaded = await uploadTemplateMedia(
      {
        appId: this.account.appId,
        accessToken: this.account.accessToken,
        graphApiVersion: this.account.graphApiVersion,
        image: fetched.image,
      },
      this.fetchImpl,
    );
    if (!uploaded.ok) {
      throw this.toError(
        { ok: false, httpStatus: uploaded.httpStatus, body: null, error: uploaded.error },
        uploaded.step === 'session' ? '헤더 이미지 업로드 세션' : '헤더 이미지 업로드',
      );
    }
    return uploaded.handle;
  }

  async submitForReview(id: string): Promise<TemplateReview> {
    const template = await this.get(id);
    if (!template) {
      throw new TemplateProviderError('이 메시징 계정에 그 템플릿이 없습니다', 'whatsapp_cloud', 404);
    }
    return template.review;
  }

  /** 이 메시징 계정에 없으면 `deleted`(MasterTemplateService 가 Twilio 404 를 다루는 방식과 같다). */
  async getReview(id: string): Promise<TemplateReview> {
    const template = await this.get(id);
    return template ? template.review : { status: 'deleted' };
  }

  async delete(id: string): Promise<'deleted' | 'absent'> {
    const template = await this.get(id);
    if (!template) return 'absent';
    const query = new URLSearchParams({ name: template.name, hsm_id: id });
    const response = await callGraph<{ success?: unknown }>(
      `${this.templatesUrl}?${query.toString()}`,
      { method: 'DELETE', accessToken: this.account.accessToken },
      this.fetchImpl,
    );
    if (isMissing(response)) return 'absent';
    if (!response.ok) throw this.toError(response, '템플릿 삭제');
    return 'deleted';
  }
}
