/**
 * WhatsApp Cloud API 웹훅 값 읽기 — 파서들이 같이 쓴다(내부 구현, 패키지 루트로 내보내지 않는다).
 * `toWhatsAppAddress` 만 예외로 `webhook-parser` 가 옛 경로 호환을 위해 다시 내보낸다.
 */

/** 웹훅 `entry` 중 파서가 읽는 칸 — `id`(메시징 계정 id) · `time`(초). */
export interface EntryContext {
  id?: unknown;
  time?: unknown;
}

/** `wa_id` · 표시 번호 → `whatsapp:+<숫자>`. 숫자가 없으면 `null`. */
export function toWhatsAppAddress(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const digits = value.replace(/\D/g, '');
  return digits ? `whatsapp:+${digits}` : null;
}

export function str(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

export function objectOf(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/**
 * Meta id → 문자열. 숫자로 오면 안전 정수일 때만 믿는다 — 2^53 을 넘은 숫자는 `JSON.parse` 에서 이미
 * 끝자리가 바뀌어 있어 다른 템플릿을 가리킬 수 있다.
 */
export function idString(value: unknown): string | null {
  if (typeof value === 'string') return /^\d+$/.test(value) ? value : null;
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) return String(value);
  return null;
}

/** Meta 타임스탬프는 초 단위 epoch 다. */
export function epochSeconds(value: unknown): Date | null {
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  const seconds = Number(value);
  if (!Number.isFinite(seconds) || seconds <= 0) return null;
  const date = new Date(seconds * 1000);
  return Number.isNaN(date.getTime()) ? null : date;
}
