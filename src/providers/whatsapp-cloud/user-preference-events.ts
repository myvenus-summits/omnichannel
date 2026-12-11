/**
 * WhatsApp Cloud API `user_preferences` 웹훅 → 정규화 이벤트 (AXRND-190).
 *
 * 고객이 WhatsApp 에서 우리 비즈니스의 마케팅 메시지를 끄거나(`stop`) 다시 켤 때(`resume`) 온다. 모양은 Meta
 * 웹훅 참조 문서 `user_preferences`(12-11 원문)를 따른다. 실수신 payload 는 아직 없다.
 *
 * - Meta 는 끈 고객에게 마케팅 템플릿을 보내지 않는다 — 요청은 받고 상태 웹훅(`failed` · 131050)으로 돌려준다.
 *   이 이벤트는 호스트의 수신거부 기록 · 발송 대상 제외를 Meta 와 맞추는 자리다.
 * - 앱 웹훅 구독에 `user_preferences` field 를 켜야 온다.
 * - `entry[].id` 는 메시징 계정 id 다(템플릿 웹훅과 같다). 어느 번호로 바꿨는지는 `metadata.phone_number_id`.
 * - 고객이 사용자 이름을 쓰고 번호 공유를 막았으면 `wa_id` 가 빠진다 — 그때 `contactIdentifier` 는 null 이고
 *   비즈니스 범위 사용자 id(`user_id`, 켠 계정만)만 올 수 있다.
 * - 관심 있음 · 관심 없음 피드백은 이 웹훅을 부르지 않는다(Meta 마케팅 템플릿 문서).
 */

import { epochSeconds, idString, objectOf, str, toWhatsAppAddress } from './webhook-values';

export const USER_PREFERENCES_FIELD = 'user_preferences';

export function isUserPreferencesField(field: unknown): field is typeof USER_PREFERENCES_FIELD {
  return field === USER_PREFERENCES_FIELD;
}

export interface UserPreferenceHookEvent {
  provider: 'meta_cloud';
  /** 메시징 계정 id(`entry[].id`). */
  messagingAccountId: string;
  /** 고객이 설정을 바꾼 대화의 우리 번호 Cloud API id(`metadata.phone_number_id`). 없으면 null. */
  phoneNumberId: string | null;
  /** 우리 번호 `whatsapp:+<숫자>`(`metadata.display_phone_number`). 없으면 null. */
  businessAddress: string | null;
  /** 고객 `whatsapp:+<숫자>`(`wa_id`) — 수신 메시지의 `contactIdentifier` 와 같은 모양. 사용자 이름만 쓰는 고객은 null. */
  contactIdentifier: string | null;
  /** 비즈니스 범위 사용자 id(`user_id`). 켜지 않은 계정은 null. */
  userId: string | null;
  /** 문서상 값은 `marketing_messages` 하나. 없으면 null. */
  category: string | null;
  /** 문서에 없는 값은 `unknown` — 원래 값은 `providerValue`. */
  preference: 'stop' | 'resume' | 'unknown';
  providerValue: string;
  /**
   * 고객이 바꾼 시각(항목의 `timestamp`, 없으면 `entry[].time`). 웹훅은 늦거나 순서가 바뀌어 오고, 실패하면
   * 같은 요청이 다시 온다 — 최신 선택을 가리는 일은 호스트가 이 시각으로 한다.
   */
  occurredAt: Date | null;
}

/** 항목 하나 — 이벤트와, 그 고객 것만 남긴 `value`(격리 · 다시 처리용 본문). */
export type UserPreferenceParse = { event: UserPreferenceHookEvent; value: unknown } | { skip: string };

interface EntryContext {
  id?: unknown;
  time?: unknown;
}

export function parseUserPreferencesChange(value: unknown, entry: EntryContext): UserPreferenceParse[] {
  const messagingAccountId = idString(entry.id);
  if (!messagingAccountId) return [{ skip: '메시징 계정 id(entry.id) 없음' }];
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return [{ skip: 'value 가 객체가 아님' }];

  const record = value as Record<string, unknown>;
  const items = Array.isArray(record.user_preferences) ? record.user_preferences : [];
  if (items.length === 0) return [{ skip: '수신 설정 항목(user_preferences) 없음' }];

  const metadata = objectOf(record.metadata);
  const phoneNumberId = str(metadata?.phone_number_id);
  const businessAddress = toWhatsAppAddress(metadata?.display_phone_number);
  const contacts = Array.isArray(record.contacts) ? record.contacts : [];

  return items.map((raw): UserPreferenceParse => {
    const item = objectOf(raw);
    if (!item) return { skip: '수신 설정 항목이 객체가 아님' };
    const providerValue = str(item.value);
    if (!providerValue) return { skip: '수신 설정 값(value) 없음' };
    const waId = str(item.wa_id);
    const userId = str(item.user_id);
    if (!waId && !userId) return { skip: '고객 식별자(wa_id · user_id) 없음' };

    const normalized = providerValue.trim().toLowerCase();
    const event: UserPreferenceHookEvent = {
      provider: 'meta_cloud',
      messagingAccountId,
      phoneNumberId,
      businessAddress,
      contactIdentifier: toWhatsAppAddress(waId),
      userId,
      category: str(item.category),
      preference: normalized === 'stop' || normalized === 'resume' ? normalized : 'unknown',
      providerValue,
      occurredAt: epochSeconds(item.timestamp) ?? epochSeconds(entry.time),
    };
    return { event, value: { ...record, contacts: sameCustomer(contacts, waId, userId), user_preferences: [raw] } };
  });
}

/** 다른 고객의 연락처는 격리 본문에 싣지 않는다. */
function sameCustomer(contacts: unknown[], waId: string | null, userId: string | null): unknown[] {
  return contacts.filter((contact) => {
    const c = objectOf(contact);
    if (!c) return false;
    return (waId !== null && c.wa_id === waId) || (userId !== null && c.user_id === userId);
  });
}
