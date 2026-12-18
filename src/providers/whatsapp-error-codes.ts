/**
 * WhatsApp 발송 실패 코드 → 공급사와 무관한 분류(AXRND-188 C4).
 *
 * Twilio 는 63xxx, Cloud API 는 13xxxx 를 준다. 호스트의 화면 문구 · 대량 발송 일시정지 규칙이 코드
 * 숫자에 직접 묶이면 번호를 전환하는 순간 규칙이 조용히 빠진다. 그래서 분류로 판정하게 한다.
 *
 * 표는 Meta · Twilio 공개 문서 기준이다. 확신 없는 코드는 넣지 않았다 — 모르는 코드는 `unknown` 이고
 * 원래 코드는 호출부가 그대로 저장한다. 실측 대조는 P2(MD 전환)에서 한다.
 */
export type WhatsAppErrorCategory =
  /** 24시간 고객 응대 창 밖 — 템플릿으로만 보낼 수 있다. */
  | 'outside_window'
  /** Meta 가 마케팅 메시지를 전달하지 않기로 했다(고객별 마케팅 상한 등). */
  | 'marketing_not_delivered'
  /** 고객이 마케팅 수신을 끊었다. */
  | 'user_opted_out'
  /** 받을 수 없는 번호(WhatsApp 미사용 · 잘못된 번호 · 자기 자신). */
  | 'invalid_recipient'
  /** 처리량 · 스팸 · 번호-고객 쌍 발송 상한. 잠시 뒤 다시 보낼 수 있다. */
  | 'rate_limited'
  /** 템플릿 없음 · 인자 불일치 · 일시정지 · 비활성. */
  | 'template_error'
  /** WhatsApp 정책 · 실험군 · 계정 잠금 등 플랫폼 제한. */
  | 'platform_restriction'
  /** 결제 수단 · 결제 자격 문제(Cloud API 메시징 계정). */
  | 'payment_required'
  /** 토큰 · 권한 문제. */
  | 'auth_failed'
  /** 미디어 다운로드 · 업로드 실패. */
  | 'media_error'
  /** 공급사 일시 장애. 다시 시도할 수 있다. */
  | 'provider_unavailable'
  | 'unknown';

const CATEGORY_BY_CODE: Readonly<Record<number, WhatsAppErrorCategory>> = {
  // --- Twilio (대량 발송 실패 상위 코드 포함)
  63016: 'outside_window',
  63018: 'rate_limited',
  63024: 'invalid_recipient',
  63032: 'platform_restriction',
  63049: 'marketing_not_delivered',
  20003: 'auth_failed',

  // --- WhatsApp Cloud API
  131047: 'outside_window',
  131049: 'marketing_not_delivered',
  131050: 'user_opted_out',
  131026: 'invalid_recipient',
  131021: 'invalid_recipient',
  // 이 메시지는 BSUID 수신자에게 못 보낸다(인증 템플릿) — 고객 단위 실패다(Meta business-scoped-user-ids, AXRND-507).
  131062: 'invalid_recipient',
  130429: 'rate_limited',
  131048: 'rate_limited',
  131056: 'rate_limited',
  132000: 'template_error',
  132001: 'template_error',
  132005: 'template_error',
  132007: 'template_error',
  132012: 'template_error',
  132015: 'template_error',
  132016: 'template_error',
  130472: 'platform_restriction',
  131031: 'platform_restriction',
  368: 'platform_restriction',
  131042: 'payment_required',
  190: 'auth_failed',
  131052: 'media_error',
  131053: 'media_error',
  131000: 'provider_unavailable',
  131016: 'provider_unavailable',
};

export function classifyWhatsAppError(code: number | string | null | undefined): WhatsAppErrorCategory {
  if (code === null || code === undefined || code === '') return 'unknown';
  const numeric = typeof code === 'number' ? code : Number(String(code).replace(/[^\d]/g, ''));
  if (!Number.isFinite(numeric)) return 'unknown';
  return CATEGORY_BY_CODE[numeric] ?? 'unknown';
}

/**
 * 대량 발송을 멈춰야 하는 분류. 계속 보내면 실패만 쌓이거나 번호 품질이 떨어진다.
 * `marketing_not_delivered` · `invalid_recipient` 는 고객 단위 실패라 멈출 이유가 아니다.
 */
export function shouldPauseBulkSend(category: WhatsAppErrorCategory): boolean {
  return (
    category === 'rate_limited' ||
    category === 'template_error' ||
    category === 'payment_required' ||
    category === 'auth_failed' ||
    category === 'platform_restriction'
  );
}
