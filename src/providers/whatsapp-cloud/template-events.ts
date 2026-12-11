import type { ApprovalStatus } from '../../interfaces/master-template.interface';
import { toCloudApprovalStatus } from '../template-manager/cloud-status';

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

export const TEMPLATE_WEBHOOK_FIELDS = [
  'message_template_status_update',
  'template_category_update',
  'message_template_quality_update',
] as const;

export type TemplateWebhookField = (typeof TEMPLATE_WEBHOOK_FIELDS)[number];

export function isTemplateWebhookField(field: unknown): field is TemplateWebhookField {
  return (TEMPLATE_WEBHOOK_FIELDS as readonly unknown[]).includes(field);
}

interface TemplateHookEventBase {
  provider: 'meta_cloud';
  /** 템플릿이 속한 메시징 계정 id(`entry[].id`). 호스트는 이 값으로 병원을 정한다. */
  messagingAccountId: string;
  /**
   * Meta 템플릿 id(`message_template_id`, 문자열로). Meta 는 JSON 숫자로 보내므로 안전 정수 범위
   * (2^53)를 넘으면 본문 파싱에서 이미 자릿수가 깨진다 — 그때는 `null` 이고 이름 · 언어로만 찾는다.
   */
  templateId: string | null;
  templateName: string;
  language: string;
  /** 웹훅이 생긴 시각(`entry[].time`). 없으면 null. 웹훅은 늦거나 순서가 바뀌어 올 수 있다. */
  occurredAt: Date | null;
}

/** 템플릿 상태 변화(`message_template_status_update`). */
export interface TemplateStatusHookEvent extends TemplateHookEventBase {
  type: 'status';
  /**
   * 패키지 어휘(`createTemplateManager` 의 `TemplateReview.status` 와 같은 표). 상태가 아니라 사건인 값
   * (`FLAGGED` · `REINSTATED` · `LOCKED` · `LIMIT_EXCEEDED` · `ARCHIVED` · `UNARCHIVED`)은 `unknown` 이다 —
   * 지금 상태가 필요하면 `getReviewStatus` 로 다시 읽는다.
   */
  status: ApprovalStatus;
  /** Meta 원래 값(`event`). */
  providerStatus: string;
  /** 사유(`reason`). `NONE` · null 이면 null. */
  reason: string | null;
  /** 이벤트에 실린 카테고리(`message_template_category`). 없으면 null. */
  category: string | null;
  /** 형식 오류(`INVALID_FORMAT`)로 거절될 때만 온다. */
  rejection: { reason: string | null; recommendation: string | null } | null;
  /** 비활성일 때만(`disable_info.disable_date`). */
  disabledAt: Date | null;
  /** 잠금 · 정지 관련 안내(`other_info`). `title` 예: FIRST_PAUSE · SECOND_PAUSE · UNPAUSE. */
  otherInfo: { title: string | null; description: string | null } | null;
}

/**
 * 카테고리 변화(`template_category_update`). Meta 는 같은 field 로 두 번 보낸다:
 *
 * - `impending` — 자동 재분류 **예고**. `category` 는 지금 카테고리, `upcomingCategory` 는 `upcomingAt`
 *   에 바뀔 카테고리다(문서상 24시간 뒤). Meta 원문은 지금 값을 `new_category`, 바뀔 값을
 *   `correct_category` 에 싣는다 — 이름이 반대로 읽히므로 여기서 풀어 둔다.
 * - `changed` — 바뀐 뒤. `previousCategory` → `category`.
 *
 * 발송 경로(마케팅 · utility)를 카테고리로 고르는 호스트는 `changed` 에서 바꾼다.
 */
export interface TemplateCategoryHookEvent extends TemplateHookEventBase {
  type: 'category';
  phase: 'impending' | 'changed';
  /** 이 이벤트 시점의 카테고리 — `changed` 면 바뀐 값, `impending` 이면 아직 지금 값. */
  category: string;
  previousCategory: string | null;
  upcomingCategory: string | null;
  upcomingAt: Date | null;
}

/** 품질 점수 변화(`message_template_quality_update`). 값: GREEN · YELLOW · RED · UNKNOWN. */
export interface TemplateQualityHookEvent extends TemplateHookEventBase {
  type: 'quality';
  quality: string;
  previousQuality: string | null;
}

export type TemplateHookEvent =
  | TemplateStatusHookEvent
  | TemplateCategoryHookEvent
  | TemplateQualityHookEvent;

export type TemplateParse = { event: TemplateHookEvent } | { skip: string };

interface EntryContext {
  id?: unknown;
  time?: unknown;
}

export function parseTemplateChange(
  field: TemplateWebhookField,
  value: unknown,
  entry: EntryContext,
): TemplateParse {
  const messagingAccountId = idString(entry.id);
  if (!messagingAccountId) return { skip: '메시징 계정 id(entry.id) 없음' };
  if (typeof value !== 'object' || value === null) return { skip: 'value 가 객체가 아님' };

  const record = value as Record<string, unknown>;
  const templateName = str(record.message_template_name);
  if (!templateName) return { skip: '템플릿 이름 없음' };

  const base: TemplateHookEventBase = {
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

function statusEvent(base: TemplateHookEventBase, record: Record<string, unknown>): TemplateParse {
  const providerStatus = str(record.event);
  if (!providerStatus) return { skip: '상태(event) 없음' };

  const reason = str(record.reason);
  const rejection = objectOf(record.rejection_info);
  const disable = objectOf(record.disable_info);
  const other = objectOf(record.other_info);

  return {
    event: {
      ...base,
      type: 'status',
      status: toCloudApprovalStatus(providerStatus),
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

function categoryEvent(base: TemplateHookEventBase, record: Record<string, unknown>): TemplateParse {
  const category = str(record.new_category);
  if (!category) return { skip: '카테고리(new_category) 없음' };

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

function qualityEvent(base: TemplateHookEventBase, record: Record<string, unknown>): TemplateParse {
  const quality = str(record.new_quality_score);
  if (!quality) return { skip: '품질 점수(new_quality_score) 없음' };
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

function str(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

function objectOf(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/**
 * Meta id → 문자열. 숫자로 오면 안전 정수일 때만 믿는다 — 2^53 을 넘은 숫자는 `JSON.parse` 에서 이미
 * 끝자리가 바뀌어 있어 다른 템플릿을 가리킬 수 있다.
 */
function idString(value: unknown): string | null {
  if (typeof value === 'string') return /^\d+$/.test(value) ? value : null;
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) return String(value);
  return null;
}

/** Meta 타임스탬프는 초 단위 epoch 다. */
function epochSeconds(value: unknown): Date | null {
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  const seconds = Number(value);
  if (!Number.isFinite(seconds) || seconds <= 0) return null;
  const date = new Date(seconds * 1000);
  return Number.isNaN(date.getTime()) ? null : date;
}
