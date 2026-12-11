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
export declare function toWhatsAppAddress(value: unknown): string | null;
export declare function str(value: unknown): string | null;
export declare function objectOf(value: unknown): Record<string, unknown> | null;
/**
 * Meta id → 문자열. 숫자로 오면 안전 정수일 때만 믿는다 — 2^53 을 넘은 숫자는 `JSON.parse` 에서 이미
 * 끝자리가 바뀌어 있어 다른 템플릿을 가리킬 수 있다.
 */
export declare function idString(value: unknown): string | null;
/** Meta 타임스탬프는 초 단위 epoch 다. */
export declare function epochSeconds(value: unknown): Date | null;
//# sourceMappingURL=webhook-values.d.ts.map