import {
  isWhatsAppCloudPayload,
  parseWhatsAppCloudWebhook,
  toWhatsAppAddress,
} from './webhook-parser';

/**
 * 모양은 Meta 웹훅 문서의 `messages` field 예시를 따른다. 번호는 북미 가상 대역(555-01xx)만 쓴다.
 */
const BUSINESS = '12125550100';
const CUSTOMER = '12025550142';
const OTHER_CUSTOMER = '12025550143';
const PHONE_NUMBER_ID = '106540352242922';

function payloadOf(value: Record<string, unknown>, field = 'messages') {
  return {
    object: 'whatsapp_business_account',
    entry: [
      {
        id: '102290129340398',
        changes: [
          {
            field,
            value: {
              messaging_product: 'whatsapp',
              metadata: { display_phone_number: BUSINESS, phone_number_id: PHONE_NUMBER_ID },
              ...value,
            },
          },
        ],
      },
    ],
  };
}

function inbound(message: Record<string, unknown>, contacts: unknown = [{ profile: { name: 'Test Customer' }, wa_id: CUSTOMER }]) {
  return payloadOf({
    contacts,
    messages: [{ from: CUSTOMER, id: 'wamid.IN1', timestamp: '1765332000', ...message }],
  });
}

function onlyMessage(payload: unknown) {
  const { events, skipped } = parseWhatsAppCloudWebhook(payload);
  expect(skipped).toEqual([]);
  expect(events).toHaveLength(1);
  return events[0];
}

describe('parseWhatsAppCloudWebhook — 메시지', () => {
  it('텍스트: 식별자를 Twilio 경로와 같은 whatsapp:+<숫자> 로 만든다', () => {
    const { event, phoneNumberId } = onlyMessage(inbound({ type: 'text', text: { body: 'Halo, mau tanya harga' } }));

    expect(phoneNumberId).toBe(PHONE_NUMBER_ID);
    expect(event).toMatchObject({
      type: 'message',
      channelConversationId: `whatsapp:+${CUSTOMER}`,
      contactIdentifier: `whatsapp:+${CUSTOMER}`,
      channelAccountId: `whatsapp:+${BUSINESS}`,
      contactName: 'Test Customer',
    });
    expect(event.message).toEqual({
      channelMessageId: 'wamid.IN1',
      direction: 'inbound',
      senderName: 'Test Customer',
      contentType: 'text',
      contentText: 'Halo, mau tanya harga',
      timestamp: new Date(1765332000 * 1000),
      metadata: { provider: 'meta_cloud', phoneNumberId: PHONE_NUMBER_ID, waId: CUSTOMER, messageType: 'text' },
    });
  });

  it('타임스탬프는 초 단위로 읽는다(밀리초로 읽으면 1970년)', () => {
    const { event } = onlyMessage(inbound({ type: 'text', text: { body: 'x' } }));
    expect(event.message?.timestamp.getUTCFullYear()).toBe(2025);
  });

  it('템플릿 quick-reply 탭: buttonPayload · buttonText 를 Twilio 경로와 같은 키로 남긴다', () => {
    const { event } = onlyMessage(
      inbound({ type: 'button', button: { text: 'Konfirmasi', payload: 'CONFIRM_BOOKING' }, context: { from: BUSINESS, id: 'wamid.OUT1' } }),
    );
    expect(event.message).toMatchObject({
      contentType: 'text',
      contentText: 'Konfirmasi',
      replyToExternalId: 'wamid.OUT1',
      metadata: { buttonPayload: 'CONFIRM_BOOKING', buttonText: 'Konfirmasi' },
    });
  });

  it('인터랙티브 버튼 · 목록 응답: id 를 buttonPayload 로', () => {
    const button = onlyMessage(
      inbound({ type: 'interactive', interactive: { type: 'button_reply', button_reply: { id: 'yes', title: 'Ya' } } }),
    );
    expect(button.event.message).toMatchObject({ contentText: 'Ya', metadata: { buttonPayload: 'yes', buttonText: 'Ya' } });

    const list = onlyMessage(
      inbound({
        type: 'interactive',
        interactive: { type: 'list_reply', list_reply: { id: 'slot-2', title: '14:00', description: 'Sabtu' } },
      }),
    );
    expect(list.event.message?.metadata).toMatchObject({
      buttonPayload: 'slot-2',
      buttonText: '14:00',
      listReplyDescription: 'Sabtu',
    });
  });

  it('이미지: URL 대신 미디어 id(mediaRef)를 싣고, 캡션은 본문으로', () => {
    const { event } = onlyMessage(
      inbound({ type: 'image', image: { id: '1479537139650973', mime_type: 'image/jpeg', sha256: 'x', caption: 'foto' } }),
    );
    expect(event.message).toMatchObject({
      contentType: 'image',
      contentText: 'foto',
      mediaRef: { id: '1479537139650973', mimeType: 'image/jpeg' },
      metadata: { mediaId: '1479537139650973', mimeType: 'image/jpeg' },
    });
    expect(event.message?.contentMediaUrl).toBeUndefined();
  });

  it('문서 · 스티커 · 음성 · 영상', () => {
    const doc = onlyMessage(
      inbound({ type: 'document', document: { id: 'D1', mime_type: 'application/pdf', filename: 'hasil-lab.pdf' } }),
    );
    expect(doc.event.message).toMatchObject({
      contentType: 'file',
      mediaRef: { id: 'D1', mimeType: 'application/pdf', fileName: 'hasil-lab.pdf' },
    });

    const sticker = onlyMessage(inbound({ type: 'sticker', sticker: { id: 'S1', mime_type: 'image/webp', animated: false } }));
    expect(sticker.event.message).toMatchObject({ contentType: 'image', metadata: { sticker: true } });

    const voice = onlyMessage(inbound({ type: 'audio', audio: { id: 'A1', mime_type: 'audio/ogg; codecs=opus', voice: true } }));
    expect(voice.event.message).toMatchObject({ contentType: 'audio', metadata: { voice: true } });

    const video = onlyMessage(inbound({ type: 'video', video: { id: 'V1', mime_type: 'video/mp4' } }));
    expect(video.event.message).toMatchObject({ contentType: 'video', mediaRef: { id: 'V1' } });
  });

  it('위치: 이름 · 주소 · 좌표를 본문으로', () => {
    const { event } = onlyMessage(
      inbound({ type: 'location', location: { latitude: -6.2, longitude: 106.8, name: 'Klinik', address: 'Jl. Contoh 1' } }),
    );
    expect(event.message?.contentText).toBe('Klinik · Jl. Contoh 1 · -6.2,106.8');
    expect(event.message?.metadata?.location).toEqual({
      latitude: -6.2,
      longitude: 106.8,
      name: 'Klinik',
      address: 'Jl. Contoh 1',
    });
  });

  it('위치에 모르는 필드가 와도 네 필드만 남긴다', () => {
    const { event } = onlyMessage(
      inbound({ type: 'location', location: { latitude: 1, longitude: 2, url: 'https://x', extra: { a: 1 } } }),
    );
    expect(event.message?.metadata?.location).toEqual({ latitude: 1, longitude: 2 });
  });

  it('연락처 공유: contactName · contactPhone 을 바로 채운다', () => {
    const { event } = onlyMessage(
      inbound({
        type: 'contacts',
        contacts: [{ name: { formatted_name: 'Teman Saya', first_name: 'Teman' }, phones: [{ phone: '+1 202-555-0143', wa_id: OTHER_CUSTOMER, type: 'CELL' }] }],
      }),
    );
    expect(event.message).toMatchObject({
      contentType: 'contact',
      contentText: 'Teman Saya',
      metadata: { contactName: 'Teman Saya', contactPhone: '+1 202-555-0143' },
    });
    // 카드 원본(주소 · 이메일 등)은 저장하지 않는다.
    expect(event.message?.metadata).not.toHaveProperty('contacts');
  });

  it('Click-to-WhatsApp referral: Twilio 경로와 같은 CtwaReferral 키로', () => {
    const { event } = onlyMessage(
      inbound({
        type: 'text',
        text: { body: 'Saya tertarik' },
        referral: {
          source_url: 'https://fb.me/xxxx',
          source_id: '120200000000000001',
          source_type: 'ad',
          headline: 'Promo',
          body: 'Diskon',
          media_type: 'image',
          image_url: 'https://scontent.example/ad.jpg',
          ctwa_clid: 'ARAkLkA8rmlFeiCktEJQ',
        },
      }),
    );
    expect(event.message?.metadata?.referral).toEqual({
      ctwaClid: 'ARAkLkA8rmlFeiCktEJQ',
      sourceId: '120200000000000001',
      sourceType: 'ad',
      sourceUrl: 'https://fb.me/xxxx',
      headline: 'Promo',
      body: 'Diskon',
      mediaContentType: 'image',
      mediaUrl: 'https://scontent.example/ad.jpg',
    });
  });

  it('반응: 이모지가 있으면 react, 비어 있으면 unreact', () => {
    const react = onlyMessage(inbound({ type: 'reaction', reaction: { message_id: 'wamid.OUT1', emoji: '👍' } }));
    expect(react.event).toMatchObject({
      type: 'reaction',
      contactIdentifier: `whatsapp:+${CUSTOMER}`,
      reaction: { targetMessageId: 'wamid.OUT1', emoji: '👍', action: 'react' },
    });

    const unreact = onlyMessage(inbound({ type: 'reaction', reaction: { message_id: 'wamid.OUT1' } }));
    expect(unreact.event.reaction).toEqual({ targetMessageId: 'wamid.OUT1', emoji: '', action: 'unreact' });
  });

  it('지원하지 않는 종류는 본문 없이 종류만 남겨 저장한다', () => {
    const { event } = onlyMessage(
      inbound({ type: 'unsupported', errors: [{ code: 131051, title: 'Message type unknown' }] }),
    );
    expect(event.message).toMatchObject({
      contentType: 'text',
      metadata: { unsupportedType: 'unsupported', errors: [131051] },
    });
    expect(event.message?.contentText).toBeUndefined();
  });

  it('이름은 배열 위치가 아니라 wa_id 로 짝짓는다', () => {
    const payload = payloadOf({
      contacts: [
        { profile: { name: 'Second' }, wa_id: OTHER_CUSTOMER },
        { profile: { name: 'First' }, wa_id: CUSTOMER },
      ],
      messages: [
        { from: CUSTOMER, id: 'wamid.A', timestamp: '1765332000', type: 'text', text: { body: 'a' } },
        { from: OTHER_CUSTOMER, id: 'wamid.B', timestamp: '1765332001', type: 'text', text: { body: 'b' } },
      ],
    });
    const { events } = parseWhatsAppCloudWebhook(payload);
    expect(events.map((e) => [e.event.message?.channelMessageId, e.event.contactName])).toEqual([
      ['wamid.A', 'First'],
      ['wamid.B', 'Second'],
    ]);
  });

  it('이름이 없으면 번호를 발신자 이름으로 쓰고 contactName 은 비운다', () => {
    const { event } = onlyMessage(inbound({ type: 'text', text: { body: 'x' } }, []));
    expect(event.contactName).toBeUndefined();
    expect(event.message?.senderName).toBe(`whatsapp:+${CUSTOMER}`);
  });
});

describe('parseWhatsAppCloudWebhook — 상태', () => {
  it('한 요청의 메시지 · 상태 · 여러 entry 를 모두 돌려준다', () => {
    const first = inbound({ type: 'text', text: { body: 'x' } });
    const second = payloadOf({
      statuses: [
        { id: 'wamid.OUT1', status: 'delivered', timestamp: '1765332005', recipient_id: CUSTOMER },
        { id: 'wamid.OUT2', status: 'read', timestamp: '1765332006', recipient_id: CUSTOMER },
      ],
    });
    const payload = { ...first, entry: [...first.entry, ...second.entry] };

    const { events, skipped } = parseWhatsAppCloudWebhook(payload);
    expect(skipped).toEqual([]);
    expect(events.map((e) => e.event.type)).toEqual(['message', 'status_update', 'status_update']);
    expect(events[1].event.status).toEqual({ messageId: 'wamid.OUT1', status: 'delivered' });
  });

  it('실패: 첫 오류의 코드 · 제목 — 상세를 싣는다', () => {
    const { events } = parseWhatsAppCloudWebhook(
      payloadOf({
        statuses: [
          {
            id: 'wamid.OUT1',
            status: 'failed',
            recipient_id: CUSTOMER,
            errors: [
              {
                code: 131049,
                title: 'This message was not delivered to maintain healthy ecosystem engagement.',
                error_data: { details: 'In order to maintain a healthy ecosystem engagement, the message failed to be delivered.' },
              },
            ],
          },
        ],
      }),
    );
    expect(events[0].event).toMatchObject({
      type: 'status_update',
      contactIdentifier: `whatsapp:+${CUSTOMER}`,
      status: {
        messageId: 'wamid.OUT1',
        status: 'failed',
        errorCode: 131049,
        errorMessage:
          'This message was not delivered to maintain healthy ecosystem engagement. — In order to maintain a healthy ecosystem engagement, the message failed to be delivered.',
      },
    });
  });

  describe('biz_opaque_callback_data (AXRND-506)', () => {
    /** 12-18 실측 상태 항목의 키 모양(MM API 발송 · sent). 값은 가짜. */
    const measuredSent = (extra: Record<string, unknown>) => ({
      id: 'wamid.OUT1',
      status: 'sent',
      timestamp: '1765332005',
      recipient_id: CUSTOMER,
      recipient_user_id: 'ID.1234567890',
      pricing: { billable: true, pricing_model: 'PMP', category: 'marketing_lite', type: 'regular' },
      ...extra,
    });

    it('보낼 때 실은 값을 그대로 싣는다 — 다듬지 않는다(앞뒤 공백 · 유니코드 포함)', () => {
      const { events } = parseWhatsAppCloudWebhook(
        payloadOf({
          statuses: [
            measuredSent({ biz_opaque_callback_data: 'mvbc:production:12:3456' }),
            measuredSent({ id: 'wamid.OUT2', biz_opaque_callback_data: ' 한글·값 ' }),
          ],
        }),
      );
      expect(events.map((e) => e.event.status)).toEqual([
        { messageId: 'wamid.OUT1', status: 'sent', bizOpaqueCallbackData: 'mvbc:production:12:3456' },
        { messageId: 'wamid.OUT2', status: 'sent', bizOpaqueCallbackData: ' 한글·값 ' },
      ]);
    });

    it('failed 상태에 실려 와도 오류와 함께 싣는다', () => {
      const { events } = parseWhatsAppCloudWebhook(
        payloadOf({
          statuses: [
            {
              id: 'wamid.OUT1',
              status: 'failed',
              recipient_id: CUSTOMER,
              errors: [{ code: 131026, title: 'Message undeliverable' }],
              biz_opaque_callback_data: 'a',
            },
          ],
        }),
      );
      expect(events[0].event.status).toMatchObject({ errorCode: 131026, bizOpaqueCallbackData: 'a' });
    });

    it.each([
      ['없음', {}],
      ['빈 문자열', { biz_opaque_callback_data: '' }],
      ['null', { biz_opaque_callback_data: null }],
      ['숫자', { biz_opaque_callback_data: 12 }],
      ['객체', { biz_opaque_callback_data: { id: 1 } }],
    ])('%s 이면 칸을 만들지 않는다', (_label, extra) => {
      const { events } = parseWhatsAppCloudWebhook(payloadOf({ statuses: [measuredSent(extra)] }));
      expect(events[0].event.status).toEqual({ messageId: 'wamid.OUT1', status: 'sent' });
    });
  });

  it('모르는 상태(deleted 등)는 sent 로 접지 않고 건너뛴다', () => {
    const { events, skipped } = parseWhatsAppCloudWebhook(
      payloadOf({ statuses: [{ id: 'wamid.OUT1', status: 'deleted', recipient_id: CUSTOMER }] }),
    );
    expect(events).toEqual([]);
    expect(skipped).toEqual([{ reason: '읽을 수 없는 상태', messageType: 'deleted' }]);
  });
});

describe('parseWhatsAppCloudWebhook — 경계 · 이상 입력', () => {
  it('WhatsApp 웹훅이 아니면 아무것도 돌려주지 않는다', () => {
    expect(parseWhatsAppCloudWebhook({ object: 'instagram', entry: [] }).events).toEqual([]);
    expect(parseWhatsAppCloudWebhook(null).skipped).toEqual([{ reason: 'whatsapp_business_account 가 아님' }]);
    expect(parseWhatsAppCloudWebhook('x').events).toEqual([]);
  });

  it('처리하지 않는 field(라우팅 · 계정 웹훅)는 건너뛴다 — 템플릿 field 는 templateEvents 로 간다', () => {
    const { events, templateEvents, skipped } = parseWhatsAppCloudWebhook(
      payloadOf({ event: 'VERIFIED_ACCOUNT' }, 'account_update'),
    );
    expect(events).toEqual([]);
    expect(templateEvents).toEqual([]);
    expect(skipped).toEqual([{ reason: '처리하지 않는 field', field: 'account_update' }]);
  });

  it('from 이 없는 메시지(BSUID 전용 고객)는 저장하지 않고 건너뛴다 — 건너뛴 기록에 고객 정보가 없다', () => {
    const payload = payloadOf({
      contacts: [{ profile: { name: 'Secret Name' }, user_id: 'ID.123456' }],
      messages: [{ id: 'wamid.X', timestamp: '1765332000', type: 'text', text: { body: 'rahasia' } }],
    });
    const { events, skipped } = parseWhatsAppCloudWebhook(payload);
    expect(events).toEqual([]);
    expect(skipped).toHaveLength(1);
    expect(skipped[0].reason).toContain('from');
    expect(JSON.stringify(skipped)).not.toMatch(/Secret Name|rahasia|ID\.123456/);
  });

  it('메시지 id 가 없으면 건너뛴다', () => {
    const { events, skipped } = parseWhatsAppCloudWebhook(
      payloadOf({ messages: [{ from: CUSTOMER, timestamp: '1', type: 'text', text: { body: 'x' } }] }),
    );
    expect(events).toEqual([]);
    expect(skipped[0]).toEqual({ reason: '메시지 id 없음', messageType: 'text' });
  });

  it('빈 entry · 배열이 아닌 값 · null value 에서 죽지 않는다', () => {
    expect(parseWhatsAppCloudWebhook({ object: 'whatsapp_business_account' }).events).toEqual([]);
    expect(parseWhatsAppCloudWebhook({ object: 'whatsapp_business_account', entry: {} }).events).toEqual([]);
    expect(
      parseWhatsAppCloudWebhook({
        object: 'whatsapp_business_account',
        entry: [{ changes: [{ field: 'messages', value: null }, null] }],
      }).events,
    ).toEqual([]);
    expect(parseWhatsAppCloudWebhook(payloadOf({ messages: 'oops', statuses: [null] })).events).toEqual([]);
  });

  it('타임스탬프가 없거나 깨졌으면 지금 시각으로 저장한다', () => {
    const before = Date.now();
    const { event } = onlyMessage(inbound({ type: 'text', text: { body: 'x' }, timestamp: 'garbage' }));
    expect(event.message!.timestamp.getTime()).toBeGreaterThanOrEqual(before);
  });

  it('본문이 빈 텍스트는 contentText 없이 저장한다', () => {
    const { event } = onlyMessage(inbound({ type: 'text', text: { body: '' } }));
    expect(event.message?.contentText).toBeUndefined();
  });

  it('유니코드 본문 · 이름을 그대로 둔다', () => {
    const { event } = onlyMessage(
      inbound({ type: 'text', text: { body: '안녕하세요 🙏 terima kasih' } }, [{ profile: { name: '김 고객 🌸' }, wa_id: CUSTOMER }]),
    );
    expect(event.message?.contentText).toBe('안녕하세요 🙏 terima kasih');
    expect(event.contactName).toBe('김 고객 🌸');
  });
});

describe('toWhatsAppAddress · isWhatsAppCloudPayload', () => {
  it('숫자만 남기고 whatsapp:+ 를 붙인다', () => {
    expect(toWhatsAppAddress('12025550142')).toBe('whatsapp:+12025550142');
    expect(toWhatsAppAddress('+1 (202) 555-0142')).toBe('whatsapp:+12025550142');
  });

  it('숫자가 없거나 문자열이 아니면 null', () => {
    expect(toWhatsAppAddress('')).toBeNull();
    expect(toWhatsAppAddress('abc')).toBeNull();
    expect(toWhatsAppAddress(12025550142)).toBeNull();
    expect(toWhatsAppAddress(undefined)).toBeNull();
  });

  it('object 로만 판정한다', () => {
    expect(isWhatsAppCloudPayload({ object: 'whatsapp_business_account' })).toBe(true);
    expect(isWhatsAppCloudPayload({ object: 'page' })).toBe(false);
    expect(isWhatsAppCloudPayload(undefined)).toBe(false);
  });
});

describe('parseWhatsAppCloudWebhook — 이벤트 하나짜리 본문 · 시각 (AXRND-188 3차 ③)', () => {
  const two = payloadOf({
    contacts: [
      { profile: { name: 'First' }, wa_id: CUSTOMER },
      { profile: { name: 'Second' }, wa_id: OTHER_CUSTOMER },
    ],
    messages: [
      { from: CUSTOMER, id: 'wamid.A', timestamp: '1765332000', type: 'text', text: { body: 'a' } },
      { from: OTHER_CUSTOMER, id: 'wamid.B', timestamp: '1765332060', type: 'text', text: { body: 'b' } },
    ],
    statuses: [{ id: 'wamid.OUT', status: 'delivered', timestamp: '1765332120', recipient_id: CUSTOMER }],
  });

  it('시각은 초 단위 timestamp', () => {
    const { events } = parseWhatsAppCloudWebhook(two);
    expect(events.map((e) => e.occurredAt)).toEqual([
      new Date(1765332000 * 1000),
      new Date(1765332060 * 1000),
      new Date(1765332120 * 1000),
    ]);
  });

  it('메시지 본문은 그 메시지와 그 고객의 contacts 만 — 다른 고객 이름 · 형제 메시지 · 상태는 빠진다', () => {
    const { events } = parseWhatsAppCloudWebhook(two);
    const value = (events[1].source as { entry: Array<{ changes: Array<{ field: string; value: Record<string, unknown> }> }> })
      .entry[0].changes[0];
    expect(value.field).toBe('messages');
    expect(value.value.messaging_product).toBe('whatsapp');
    expect(value.value.metadata).toEqual({ display_phone_number: BUSINESS, phone_number_id: PHONE_NUMBER_ID });
    expect(value.value.contacts).toEqual([{ profile: { name: 'Second' }, wa_id: OTHER_CUSTOMER }]);
    expect((value.value.messages as unknown[]).length).toBe(1);
    expect(value.value.statuses).toBeUndefined();
  });

  it('각 본문을 다시 읽으면 같은 이벤트 하나가 나온다(메시지 · 상태)', () => {
    const { events } = parseWhatsAppCloudWebhook(two);
    for (const original of events) {
      const again = parseWhatsAppCloudWebhook(original.source);
      expect(again.skipped).toEqual([]);
      expect(again.events).toHaveLength(1);
      expect(again.events[0].event).toEqual(original.event);
      expect(again.events[0].occurredAt).toEqual(original.occurredAt);
    }
  });

  it('템플릿 웹훅 본문도 다시 읽으면 같은 이벤트', () => {
    const payload = {
      object: 'whatsapp_business_account',
      entry: [
        {
          id: '102290129340398',
          time: 1751247548,
          changes: [
            { field: 'message_template_quality_update', value: { new_quality_score: 'RED', message_template_id: 1, message_template_name: 'a', message_template_language: 'en' } },
            { field: 'message_template_status_update', value: { event: 'PAUSED', message_template_id: 2, message_template_name: 'b', message_template_language: 'en' } },
          ],
        },
      ],
    };
    const { templateEvents } = parseWhatsAppCloudWebhook(payload);
    expect(templateEvents).toHaveLength(2);
    const again = parseWhatsAppCloudWebhook(templateEvents[1].source).templateEvents;
    expect(again.map((t) => t.event)).toEqual([templateEvents[1].event]);
  });

  it('timestamp 가 없거나 이상하면 occurredAt 은 null(메시지 시각은 지금처럼 수신 시각으로)', () => {
    const { events } = parseWhatsAppCloudWebhook(inbound({ type: 'text', text: { body: 'x' }, timestamp: 'abc' }));
    expect(events[0].occurredAt).toBeNull();
    expect(events[0].event.message?.timestamp).toBeInstanceOf(Date);
  });
});

describe('parseWhatsAppCloudWebhook — 번호 없는 고객(BSUID, AXRND-507)', () => {
  /** Meta business-scoped-user-ids 문서 예시 모양 — 사용자 이름을 켠 고객, 번호(`from` · `wa_id`) 없음. */
  const BSUID = 'US.13491208655302741918';
  const BSUID_ADDR = `whatsapp:${BSUID}`;
  const bsuidContact = { profile: { name: 'Pablo M.', username: '@pablomorales' }, user_id: BSUID };
  const bsuidMessage = (message: Record<string, unknown>) =>
    payloadOf({
      contacts: [bsuidContact],
      messages: [{ from_user_id: BSUID, id: 'wamid.B1', timestamp: '1765332000', ...message }],
    });

  it('텍스트: whatsapp:<BSUID> 로 저장한다 — Twilio 가 같은 고객을 준 모양과 같다', () => {
    const { event, source } = onlyMessage(bsuidMessage({ type: 'text', text: { body: 'Halo, harga?' } }));

    expect(event).toMatchObject({
      type: 'message',
      channelConversationId: BSUID_ADDR,
      contactIdentifier: BSUID_ADDR,
      channelAccountId: `whatsapp:+${BUSINESS}`,
      contactName: 'Pablo M.',
      message: {
        channelMessageId: 'wamid.B1',
        direction: 'inbound',
        senderName: 'Pablo M.',
        contentText: 'Halo, harga?',
        metadata: { provider: 'meta_cloud', userId: BSUID, messageType: 'text' },
      },
    });
    expect(event.message?.metadata).not.toHaveProperty('waId');
    // 하나짜리 본문에도 그 고객의 contacts 가 따라간다(격리 · replay 때 이름을 다시 찾는다).
    const value = (source as { entry: Array<{ changes: Array<{ value: { contacts?: unknown[] } }> }> }).entry[0]
      .changes[0].value;
    expect(value.contacts).toEqual([bsuidContact]);
  });

  it('미디어 · 반응도 같은 식별자로', () => {
    const image = onlyMessage(bsuidMessage({ type: 'image', image: { id: 'MEDIA1', mime_type: 'image/jpeg' } })).event;
    expect(image).toMatchObject({ contactIdentifier: BSUID_ADDR, message: { contentType: 'image', mediaRef: { id: 'MEDIA1' } } });

    const reaction = onlyMessage(bsuidMessage({ type: 'reaction', reaction: { message_id: 'wamid.OUT9', emoji: '👍' } })).event;
    expect(reaction).toMatchObject({ type: 'reaction', contactIdentifier: BSUID_ADDR, reaction: { targetMessageId: 'wamid.OUT9' } });
  });

  it('번호가 있으면 번호가 식별자다 — from_user_id 는 metadata 에만 남는다(기존 대화 그대로)', () => {
    const { event } = onlyMessage(
      payloadOf({
        contacts: [{ profile: { name: 'Test Customer' }, wa_id: CUSTOMER, user_id: BSUID }],
        messages: [{ from: CUSTOMER, from_user_id: BSUID, id: 'wamid.P1', timestamp: '1765332000', type: 'text', text: { body: 'x' } }],
      }),
    );
    expect(event.contactIdentifier).toBe(`whatsapp:+${CUSTOMER}`);
    expect(event.contactName).toBe('Test Customer');
    expect(event.message?.metadata).toMatchObject({ waId: CUSTOMER, userId: BSUID });
  });

  it('이름은 배열 위치가 아니라 식별자로 짝짓는다 — 번호 고객 · BSUID 고객이 한 요청에 섞여도', () => {
    const { events, skipped } = parseWhatsAppCloudWebhook(
      payloadOf({
        contacts: [{ profile: { name: 'Phone Person' }, wa_id: CUSTOMER }, bsuidContact],
        messages: [
          { from_user_id: BSUID, id: 'wamid.M1', timestamp: '1', type: 'text', text: { body: 'a' } },
          { from: CUSTOMER, id: 'wamid.M2', timestamp: '1', type: 'text', text: { body: 'b' } },
        ],
      }),
    );
    expect(skipped).toEqual([]);
    expect(events.map((e) => [e.event.contactIdentifier, e.event.contactName])).toEqual([
      [BSUID_ADDR, 'Pablo M.'],
      [`whatsapp:+${CUSTOMER}`, 'Phone Person'],
    ]);
  });

  it('이름이 없으면 식별자를 보낸 사람 이름으로 — Twilio 경로와 같다', () => {
    const { event } = onlyMessage(
      payloadOf({ messages: [{ from_user_id: BSUID, id: 'wamid.N1', timestamp: '1', type: 'text', text: { body: 'x' } }] }),
    );
    expect(event.contactName).toBeUndefined();
    expect(event.message?.senderName).toBe(BSUID_ADDR);
  });

  it('번호도 BSUID 도 없으면 건너뛰고 키 이름만 남긴다 — 값은 싣지 않는다', () => {
    const { events, skipped } = parseWhatsAppCloudWebhook(
      payloadOf({
        contacts: [{ profile: { name: 'Secret Name' }, user_id: BSUID }],
        messages: [{ id: 'wamid.X', timestamp: '1', type: 'text', text: { body: 'rahasia' }, sender_ref: 'opaque-1' }],
      }),
    );
    expect(events).toEqual([]);
    expect(skipped).toEqual([
      { reason: 'from · from_user_id 없음', messageType: 'text', keys: ['id', 'sender_ref', 'text', 'timestamp', 'type'] },
    ]);
    expect(JSON.stringify(skipped)).not.toMatch(/Secret Name|rahasia|opaque-1|US\.1349/);
  });

  it('바뀐 BSUID(소문자 국가 · 공백)는 고객으로 보지 않는다 — 다른 사람의 대화에 붙이지 않는다', () => {
    const { events, skipped } = parseWhatsAppCloudWebhook(
      payloadOf({
        messages: [
          { from_user_id: 'us.13491208655302741918', id: 'wamid.L1', timestamp: '1', type: 'text', text: { body: 'x' } },
          { from_user_id: ` ${BSUID}`, id: 'wamid.L2', timestamp: '1', type: 'text', text: { body: 'x' } },
        ],
      }),
    );
    expect(events).toEqual([]);
    expect(skipped.map((s) => s.reason)).toEqual(['from · from_user_id 없음', 'from · from_user_id 없음']);
  });

  it('BSUID 변경 시스템 메시지는 빈 메시지로 저장하지 않고 건너뛴다 — 예전 · 새 BSUID 를 싣지 않는다', () => {
    const { events, skipped } = parseWhatsAppCloudWebhook(
      payloadOf({
        messages: [
          {
            from_user_id: 'US.99999999999999999999',
            id: 'wamid.S1',
            timestamp: '1',
            type: 'system',
            system: {
              body: `User changed from ${BSUID} to US.99999999999999999999`,
              type: 'user_changed_user_id',
              user_id: 'US.99999999999999999999',
              previous_user_id: BSUID,
            },
          },
        ],
      }),
    );
    expect(events).toEqual([]);
    expect(skipped).toEqual([
      { reason: 'BSUID 고객 시스템 메시지 — 식별자 갱신 미구현', messageType: 'system:user_changed_user_id' },
    ]);
  });

  it('상태: 번호가 없으면 recipient_user_id 로, 둘 다 있으면 번호로', () => {
    const { events } = parseWhatsAppCloudWebhook(
      payloadOf({
        statuses: [
          { id: 'wamid.O1', status: 'delivered', timestamp: '1', recipient_user_id: BSUID },
          { id: 'wamid.O2', status: 'read', timestamp: '1', recipient_id: CUSTOMER, recipient_user_id: BSUID },
          { id: 'wamid.O3', status: 'failed', timestamp: '1', errors: [{ code: 131062, title: 'BSUID recipients are not supported' }] },
        ],
      }),
    );
    expect(events.map((e) => [e.event.status?.messageId, e.event.contactIdentifier])).toEqual([
      ['wamid.O1', BSUID_ADDR],
      ['wamid.O2', `whatsapp:+${CUSTOMER}`],
      ['wamid.O3', ''],
    ]);
    expect(events[2].event.status).toMatchObject({ status: 'failed', errorCode: 131062 });
  });
});
