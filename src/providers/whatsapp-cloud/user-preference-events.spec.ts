import { parseUserPreferencesChange } from './user-preference-events';
import { parseWhatsAppCloudWebhook } from './webhook-parser';

/**
 * AXRND-190: `user_preferences` 웹훅. 모양은 Meta 웹훅 참조 문서 예시를 따르고, 번호는 북미 가상 대역(555-01xx)만 쓴다.
 */
const ACCOUNT = '102290129340398';
const BUSINESS = '12125550100';
const CUSTOMER = '12025550142';
const OTHER = '12025550143';
const T_ENTRY = 1765332000;
const T_ITEM = 1765332100;

const item = (over: Record<string, unknown> = {}) => ({
  wa_id: CUSTOMER,
  detail: 'User requested to stop marketing messages',
  category: 'marketing_messages',
  value: 'stop',
  timestamp: T_ITEM,
  ...over,
});

const valueOf = (...items: unknown[]) => ({
  messaging_product: 'whatsapp',
  metadata: { display_phone_number: BUSINESS, phone_number_id: '106540352242922' },
  contacts: [
    { profile: { name: 'Budi' }, wa_id: CUSTOMER },
    { profile: { name: 'Sari' }, wa_id: OTHER },
  ],
  user_preferences: items,
});

const entry = { id: ACCOUNT, time: T_ENTRY };

describe('parseUserPreferencesChange (AXRND-190)', () => {
  it('정상: stop 항목 → 계정 · 번호 · 고객을 Twilio 와 같은 모양으로, 시각은 항목의 timestamp', () => {
    const [parsed] = parseUserPreferencesChange(valueOf(item()), entry);
    expect(parsed).toEqual({
      event: {
        provider: 'meta_cloud',
        messagingAccountId: ACCOUNT,
        phoneNumberId: '106540352242922',
        businessAddress: `whatsapp:+${BUSINESS}`,
        contactIdentifier: `whatsapp:+${CUSTOMER}`,
        userId: null,
        category: 'marketing_messages',
        preference: 'stop',
        providerValue: 'stop',
        occurredAt: new Date(T_ITEM * 1000),
      },
      value: expect.objectContaining({ user_preferences: [item()] }),
    });
  });

  it('정상: resume · 대문자 STOP 도 읽는다, 문서에 없는 값은 unknown + 원래 값', () => {
    const results = parseUserPreferencesChange(
      valueOf(item({ value: 'resume' }), item({ value: 'STOP' }), item({ value: 'pause' })),
      entry,
    );
    expect(results.map((r) => ('event' in r ? [r.event.preference, r.event.providerValue] : r.skip))).toEqual([
      ['resume', 'resume'],
      ['stop', 'STOP'],
      ['unknown', 'pause'],
    ]);
  });

  it('경계: 항목이 여럿이면 하나씩 — 격리 본문엔 그 고객의 항목 · 연락처만 남는다', () => {
    const results = parseUserPreferencesChange(valueOf(item(), item({ wa_id: OTHER, value: 'resume' })), entry);
    expect(results).toHaveLength(2);
    const second = results[1] as { value: { contacts: unknown[]; user_preferences: unknown[] } };
    expect(second.value.user_preferences).toEqual([item({ wa_id: OTHER, value: 'resume' })]);
    expect(second.value.contacts).toEqual([{ profile: { name: 'Sari' }, wa_id: OTHER }]);
    expect(JSON.stringify(second.value)).not.toContain(CUSTOMER);
  });

  it('경계: wa_id 없이 user_id 만 오면(사용자 이름만 쓰는 고객) 번호는 null, user_id 로 넘긴다', () => {
    const [parsed] = parseUserPreferencesChange(
      { ...valueOf(item({ wa_id: undefined, user_id: 'US.13491208655302741918' })), contacts: [{ user_id: 'US.13491208655302741918' }] },
      entry,
    );
    expect(parsed).toMatchObject({
      event: { contactIdentifier: null, userId: 'US.13491208655302741918' },
      value: { contacts: [{ user_id: 'US.13491208655302741918' }] },
    });
  });

  it('경계: 항목 timestamp 가 없으면 entry.time, 둘 다 없으면 null', () => {
    const [a] = parseUserPreferencesChange(valueOf(item({ timestamp: undefined })), entry);
    const [b] = parseUserPreferencesChange(valueOf(item({ timestamp: undefined })), { id: ACCOUNT });
    expect(a).toMatchObject({ event: { occurredAt: new Date(T_ENTRY * 1000) } });
    expect(b).toMatchObject({ event: { occurredAt: null } });
  });

  it('실패: 계정 id · value · 항목 · 값 · 고객 식별자가 없으면 건너뛴 사유로 — 사유에 고객 정보가 없다', () => {
    expect(parseUserPreferencesChange(valueOf(item()), { time: T_ENTRY })).toEqual([{ skip: '메시징 계정 id(entry.id) 없음' }]);
    expect(parseUserPreferencesChange(null, entry)).toEqual([{ skip: 'value 가 객체가 아님' }]);
    expect(parseUserPreferencesChange([item()], entry)).toEqual([{ skip: 'value 가 객체가 아님' }]);
    expect(parseUserPreferencesChange(valueOf(), entry)).toEqual([{ skip: '수신 설정 항목(user_preferences) 없음' }]);
    const skips = parseUserPreferencesChange(
      valueOf('x', item({ value: '' }), item({ wa_id: undefined }), item()),
      entry,
    );
    expect(skips.slice(0, 3)).toEqual([
      { skip: '수신 설정 항목이 객체가 아님' },
      { skip: '수신 설정 값(value) 없음' },
      { skip: '고객 식별자(wa_id · user_id) 없음' },
    ]);
    expect('event' in skips[3]).toBe(true);
    expect(JSON.stringify(skips.slice(0, 3))).not.toContain(CUSTOMER);
  });
});

describe('parseWhatsAppCloudWebhook — user_preferences field (AXRND-190)', () => {
  const payloadOf = (...changes: unknown[]) => ({ object: 'whatsapp_business_account', entry: [{ ...entry, changes }] });
  const messageChange = {
    field: 'messages',
    value: {
      messaging_product: 'whatsapp',
      metadata: { display_phone_number: BUSINESS, phone_number_id: 'PNID' },
      messages: [{ from: CUSTOMER, id: 'wamid.IN1', timestamp: '1765332000', type: 'text', text: { body: 'halo' } }],
    },
  };

  it('userPreferenceEvents 로 가고, source 는 그 고객 하나만 담은 원래 모양 본문 — 다시 파싱하면 같은 이벤트', () => {
    const result = parseWhatsAppCloudWebhook(
      payloadOf(messageChange, { field: 'user_preferences', value: valueOf(item(), item({ wa_id: OTHER })) }),
    );
    expect(result.events).toHaveLength(1);
    expect(result.templateEvents).toEqual([]);
    expect(result.skipped).toEqual([]);
    expect(result.userPreferenceEvents.map((e) => e.event.contactIdentifier)).toEqual([
      `whatsapp:+${CUSTOMER}`,
      `whatsapp:+${OTHER}`,
    ]);

    const again = parseWhatsAppCloudWebhook(result.userPreferenceEvents[1].source);
    expect(again.userPreferenceEvents).toHaveLength(1);
    expect(again.userPreferenceEvents[0].event).toEqual(result.userPreferenceEvents[1].event);
    expect(JSON.stringify(result.userPreferenceEvents[1].source)).not.toContain(CUSTOMER);
  });

  it('건너뛴 항목은 field 와 함께 skipped 로(처리하지 않는 field 로 세지 않는다)', () => {
    const { userPreferenceEvents, skipped } = parseWhatsAppCloudWebhook(
      payloadOf({ field: 'user_preferences', value: valueOf(item({ value: undefined })) }),
    );
    expect(userPreferenceEvents).toEqual([]);
    expect(skipped).toEqual([{ reason: '수신 설정 값(value) 없음', field: 'user_preferences' }]);
  });
});
