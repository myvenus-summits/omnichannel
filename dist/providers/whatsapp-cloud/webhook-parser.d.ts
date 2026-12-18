import type { NormalizedWebhookEvent } from '../../types';
import { type TemplateHookEvent } from './template-events';
import { type UserPreferenceHookEvent } from './user-preference-events';
import { toWhatsAppAddress } from './webhook-values';
/**
 * WhatsApp Cloud API 웹훅(`object: whatsapp_business_account`) → 정규화 이벤트.
 *
 * 한 요청에 번호 여러 개 · 메시지와 상태가 같이 실려 올 수 있다(`entry[].changes[].value.messages` ·
 * `.statuses`). 하나만 읽으면 나머지가 조용히 사라지므로 전부 돌려준다.
 *
 * ## 식별자는 Twilio 경로와 같은 모양으로 만든다
 *
 * Twilio 는 고객을 `whatsapp:+<E164>` 로 준다. Cloud API 는 `+` 없는 숫자열(`wa_id`)을 준다. 그대로
 * 흘리면 같은 고객이 공급사를 바꾸는 순간 새 대화가 된다. 그래서 대화 id · 연락처 · 비즈니스 번호를 모두
 * `whatsapp:+<숫자>` 로 접는다 — 번호를 전환해도 기존 대화가 이어진다.
 *
 * 번호를 주지 않는 고객(사용자 이름 · BSUID 전용)은 `whatsapp:<BSUID>` 다 — Twilio 가 그 고객을 준 모양과
 * 같다(`./bsuid`, AXRND-507).
 */
export interface CloudWebhookEvent {
    event: NormalizedWebhookEvent;
    /** 이 이벤트를 받은 우리 번호의 Cloud API id(`metadata.phone_number_id`). */
    phoneNumberId: string | null;
    /** 고객이 보낸 · 상태가 바뀐 시각(Meta `timestamp`). 없으면 null. 격리 판정(나이)에 쓴다. @since 1.16.0 */
    occurredAt: Date | null;
    /**
     * 이 이벤트 하나만 담은 웹훅 본문 — 원래 요청과 같은 모양이라 그대로 다시 처리할 수 있다(수신 격리 ·
     * replay). 같은 `value` 의 다른 메시지 · 상태와 다른 고객의 `contacts` 는 뺀다. @since 1.16.0
     */
    source: unknown;
}
/** 템플릿 웹훅 이벤트와 그 하나만 담은 웹훅 본문. @since 1.16.0 */
export interface CloudTemplateWebhookEvent {
    event: TemplateHookEvent;
    source: unknown;
}
/** 마케팅 수신 설정 웹훅 이벤트와 그 고객 하나만 담은 웹훅 본문. @since 1.18.0 */
export interface CloudUserPreferenceWebhookEvent {
    event: UserPreferenceHookEvent;
    source: unknown;
}
/** 정규화하지 못하고 건너뛴 항목. 로그용이라 고객 정보를 싣지 않는다. */
export interface SkippedCloudItem {
    reason: string;
    field?: string;
    messageType?: string;
    /**
     * 건너뛴 항목의 최상위 키 이름(값은 싣지 않는다). 모양을 모르는 항목을 다음에 다룰 수 있게 남긴다.
     * @since 1.21.0
     */
    keys?: string[];
}
export interface CloudWebhookParseResult {
    events: CloudWebhookEvent[];
    /** 템플릿 상태 · 카테고리 · 품질 웹훅(`message_template_*` · `template_category_update`). @since 1.15.0 */
    templateEvents: CloudTemplateWebhookEvent[];
    /** 마케팅 수신 설정 웹훅(`user_preferences`) — 항목(고객) 하나씩. @since 1.18.0 */
    userPreferenceEvents: CloudUserPreferenceWebhookEvent[];
    skipped: SkippedCloudItem[];
}
export declare function isWhatsAppCloudPayload(payload: unknown): boolean;
export { toWhatsAppAddress };
export declare function parseWhatsAppCloudWebhook(payload: unknown): CloudWebhookParseResult;
//# sourceMappingURL=webhook-parser.d.ts.map