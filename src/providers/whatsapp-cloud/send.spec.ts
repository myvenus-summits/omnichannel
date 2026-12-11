import {
  bodyComponentsFromVariables,
  buildMediaPayload,
  buildTemplatePayload,
  buildTextPayload,
  encodeCloudTemplateId,
  isMarketingTemplate,
  parseCloudTemplateId,
  toCloudRecipient,
} from './send';

describe('toCloudRecipient', () => {
  it('whatsapp: · + · 공백 · 하이픈을 떼고 숫자만', () => {
    expect(toCloudRecipient('whatsapp:+12025550142')).toBe('12025550142');
    expect(toCloudRecipient('+1 202-555-0142')).toBe('12025550142');
    expect(toCloudRecipient('WHATSAPP:12025550142')).toBe('12025550142');
  });

  it('숫자가 없으면 null', () => {
    expect(toCloudRecipient('')).toBeNull();
    expect(toCloudRecipient('whatsapp:')).toBeNull();
  });
});

describe('buildTextPayload', () => {
  it('기본 몸통', () => {
    expect(buildTextPayload('12025550142', 'Halo')).toEqual({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: '12025550142',
      type: 'text',
      text: { body: 'Halo', preview_url: false },
    });
  });

  it('링크가 있으면 미리보기를 켠다(Twilio 는 자동이었다)', () => {
    expect(buildTextPayload('1', 'Cek https://example.com/promo').text).toEqual({
      body: 'Cek https://example.com/promo',
      preview_url: true,
    });
  });

  it('답장 대상이 Cloud API 메시지(wamid.)면 context 를 싣는다', () => {
    expect(buildTextPayload('1', 'x', { replyToExternalId: 'wamid.ABC' }).context).toEqual({ message_id: 'wamid.ABC' });
  });

  it('Twilio 시절 메시지(SM…)에 답장하면 context 를 빼고 보낸다 — Meta 가 거절한다', () => {
    expect(buildTextPayload('1', 'x', { replyToExternalId: 'SM0123456789abcdef' })).not.toHaveProperty('context');
  });

  it('messaging_account_id 는 설정됐을 때만 싣는다', () => {
    expect(buildTextPayload('1', 'x')).not.toHaveProperty('messaging_account_id');
    expect(buildTextPayload('1', 'x', { messagingAccountId: '987' }).messaging_account_id).toBe('987');
  });
});

describe('buildMediaPayload', () => {
  it('이미지: link + 캡션', () => {
    expect(buildMediaPayload('1', 'image', 'https://cdn.example/a.jpg', 'foto')).toMatchObject({
      type: 'image',
      image: { link: 'https://cdn.example/a.jpg', caption: 'foto' },
    });
  });

  it('문서: URL 의 마지막 경로를 파일 이름으로(인코딩 풀어서)', () => {
    expect(buildMediaPayload('1', 'document', 'https://cdn.example/files/hasil%20lab.pdf?sig=1', undefined)).toMatchObject({
      type: 'document',
      document: { link: 'https://cdn.example/files/hasil%20lab.pdf?sig=1', filename: 'hasil lab.pdf' },
    });
  });

  it('캡션이 없으면 caption 키를 넣지 않는다 · URL 이 깨졌으면 filename 없이', () => {
    const payload = buildMediaPayload('1', 'document', 'not a url', undefined);
    expect(payload.document).toEqual({ link: 'not a url' });
  });
});

describe('bodyComponentsFromVariables', () => {
  it('번호 순서로 정렬한다 — 10 이 2 앞에 서지 않는다', () => {
    const vars: Record<string, string> = {};
    for (let i = 12; i >= 1; i--) vars[String(i)] = `v${i}`;
    const [body] = bodyComponentsFromVariables(vars);
    expect(body.parameters.map((p) => p.text)).toEqual(Array.from({ length: 12 }, (_, i) => `v${i + 1}`));
  });

  it('변수가 없으면 구성 요소도 없다', () => {
    expect(bodyComponentsFromVariables({})).toEqual([]);
  });

  it('이름 붙은 키는 문자열 순서로', () => {
    const [body] = bodyComponentsFromVariables({ name: 'A', clinic: 'B' });
    expect(body.parameters.map((p) => p.text)).toEqual(['B', 'A']);
  });
});

describe('buildTemplatePayload', () => {
  it('변수를 본문 인자로 넣는다', () => {
    expect(
      buildTemplatePayload('12025550142', { name: 'booking_reminder', language: 'id' }, { '2': '14:00', '1': 'Budi' }),
    ).toEqual({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: '12025550142',
      type: 'template',
      template: {
        name: 'booking_reminder',
        language: { code: 'id' },
        components: [{ type: 'body', parameters: [{ type: 'text', text: 'Budi' }, { type: 'text', text: '14:00' }] }],
      },
    });
  });

  it('구성 요소를 직접 주면 변수보다 그것을 쓴다(quick-reply payload 등)', () => {
    const components = [
      { type: 'button', sub_type: 'quick_reply', index: '0', parameters: [{ type: 'payload', payload: 'CONFIRM' }] },
    ];
    const payload = buildTemplatePayload('1', { name: 't', language: 'en_US', components }, { '1': 'ignored' });
    expect((payload.template as { components: unknown }).components).toBe(components);
  });

  it('변수 없는 템플릿은 components 키를 넣지 않는다', () => {
    expect(buildTemplatePayload('1', { name: 'hello_world', language: 'en_US' }, {}).template).toEqual({
      name: 'hello_world',
      language: { code: 'en_US' },
    });
  });

  it('category 는 몸통에 싣지 않는다 — Graph 는 모르는 키를 거부할 수 있다', () => {
    const payload = buildTemplatePayload('1', { name: 'promo', language: 'id', category: 'MARKETING' }, { '1': 'x' });
    expect(JSON.stringify(payload)).not.toContain('MARKETING');
    expect(payload.template).not.toHaveProperty('category');
  });
});

describe('isMarketingTemplate', () => {
  it.each([
    ['MARKETING', true],
    ['marketing', true],
    [' Marketing ', true],
    ['UTILITY', false],
    ['AUTHENTICATION', false],
    ['', false],
    [undefined, false],
  ])('%p → %p', (category, expected) => {
    expect(isMarketingTemplate({ category })).toBe(expected);
  });
});

describe('encodeCloudTemplateId · parseCloudTemplateId', () => {
  it('왕복한다', () => {
    const id = encodeCloudTemplateId({ name: 'booking_reminder_v2', language: 'en_US' });
    expect(id).toBe('cloud:en_US:booking_reminder_v2');
    expect(parseCloudTemplateId(id)).toEqual({ name: 'booking_reminder_v2', language: 'en_US' });
  });

  it('Twilio ContentSid · 빈 이름 · 빈 언어는 null', () => {
    expect(parseCloudTemplateId('HX0123456789abcdef0123456789abcdef')).toBeNull();
    expect(parseCloudTemplateId('cloud:en_US:')).toBeNull();
    expect(parseCloudTemplateId('cloud::name')).toBeNull();
    expect(parseCloudTemplateId('cloud:')).toBeNull();
  });
});
