import {
  buildCloudTemplateFromTwilioContent,
  findCloudTemplateForContent,
  variableOccurrences,
  type CloudTemplateDefinition,
  type TwilioContentDefinition,
} from './template-mapping';

// 모양은 12-10 실측(MW Twilio 계정 · 그 WABA)을 따르고, 값은 지어낸 것이다.
const SID_A = 'HX0123456789abcdef0123456789abcdef';
const SID_B = 'HXfedcba9876543210fedcba9876543210';

function content(partial: Partial<TwilioContentDefinition> & Pick<TwilioContentDefinition, 'types'>): TwilioContentDefinition {
  return { sid: SID_A, language: 'id', approvalName: 'reservation_confirm_id', ...partial };
}

function meta(name: string, language = 'id', extra: Partial<CloudTemplateDefinition> = {}): CloudTemplateDefinition {
  return { id: '1', name, language, status: 'APPROVED', ...extra };
}

describe('variableOccurrences', () => {
  it('나온 순서대로, 반복도 센다', () => {
    expect(variableOccurrences('Hi {{1}}, {{2}} … bye {{1}}')).toEqual(['1', '2', '1']);
  });

  it('번호 사이 공백을 허용하고, 없으면 빈 배열', () => {
    expect(variableOccurrences('{{ 3 }}')).toEqual(['3']);
    expect(variableOccurrences('')).toEqual([]);
    expect(variableOccurrences(undefined)).toEqual([]);
    expect(variableOccurrences('{{name}}')).toEqual([]);
  });
});

describe('findCloudTemplateForContent', () => {
  const suffixed = (approval: string, sid: string, language = 'id') =>
    meta(`${approval}_${sid.toLowerCase()}`, language);

  it('Meta 이름 = <심사 이름>_<ContentSid 소문자> 를 찾는다(실측 규칙)', () => {
    const target = suffixed('reservation_confirm_id', SID_A);
    const result = findCloudTemplateForContent(content({ types: {} }), [
      suffixed('reservation_confirm_id', SID_B),
      target,
      meta('reservation_confirm_id'),
    ]);
    expect(result).toEqual({ template: target, matchedBy: 'sid_suffix' });
  });

  it('같은 심사 이름이 둘이어도 ContentSid 로 각자 제 것을 찾는다(실측 28쌍)', () => {
    const a = suffixed('feedback_request_id', SID_A);
    const b = suffixed('feedback_request_id', SID_B);
    const list = [a, b];
    expect(findCloudTemplateForContent({ sid: SID_A, language: 'id', approvalName: 'feedback_request_id' }, list).template).toBe(a);
    expect(findCloudTemplateForContent({ sid: SID_B, language: 'id', approvalName: 'feedback_request_id' }, list).template).toBe(b);
  });

  it('심사 이름을 몰라도(null) 꼬리로 찾는다', () => {
    const target = suffixed('anything', SID_A);
    expect(findCloudTemplateForContent({ sid: SID_A, language: 'id', approvalName: null }, [target]).template).toBe(target);
  });

  it('심사 이름이 바뀌었어도 꼬리가 같으면 찾는다(ContentSid 는 하나뿐)', () => {
    const target = suffixed('old_name', SID_A);
    expect(findCloudTemplateForContent(content({ types: {} }), [target]).template).toBe(target);
  });

  it('꼬리가 둘 이상 걸리면 정확한 이름 → 언어 순으로 좁힌다', () => {
    const exactEn = suffixed('reservation_confirm_id', SID_A, 'en');
    const exactId = suffixed('reservation_confirm_id', SID_A, 'id');
    const other = suffixed('renamed', SID_A, 'id');
    expect(findCloudTemplateForContent(content({ types: {} }), [exactEn, exactId, other]).template).toBe(exactId);
    expect(findCloudTemplateForContent(content({ types: {} }), [other, suffixed('renamed2', SID_A, 'en')]).template).toBe(other);
  });

  it('꼬리가 둘 이상인데 좁혀지지 않으면 고르지 않는다', () => {
    const result = findCloudTemplateForContent(content({ types: {}, approvalName: null }), [
      suffixed('x', SID_A, 'en'),
      suffixed('y', SID_A, 'en'),
    ]);
    expect(result).toEqual({ template: null, reason: 'ambiguous_approval_name' });
  });

  it('꼬리가 없으면 심사 이름 + 언어가 정확히 같은 것 하나', () => {
    const plain = meta('reservation_confirm_id', 'id');
    expect(findCloudTemplateForContent(content({ types: {} }), [plain, meta('reservation_confirm_id', 'en')])).toEqual({
      template: plain,
      matchedBy: 'approval_name',
    });
  });

  it('심사 이름이 같은 것이 둘이면 고르지 않는다', () => {
    const result = findCloudTemplateForContent(content({ types: {} }), [
      meta('reservation_confirm_id', 'id'),
      meta('reservation_confirm_id', 'id', { id: '2' }),
    ]);
    expect(result).toEqual({ template: null, reason: 'ambiguous_approval_name' });
  });

  it('언어가 다르면 · 목록이 비면 · 이름이 일부만 같으면 없음', () => {
    expect(findCloudTemplateForContent(content({ types: {} }), [meta('reservation_confirm_id', 'en')]).template).toBeNull();
    expect(findCloudTemplateForContent(content({ types: {} }), []).template).toBeNull();
    expect(
      findCloudTemplateForContent(content({ types: {} }), [meta(`reservation_confirm_id_${SID_A.toLowerCase()}x`)]).template,
    ).toBeNull();
    expect(findCloudTemplateForContent(content({ types: {}, approvalName: null }), [meta('reservation_confirm_id')])).toEqual({
      template: null,
      reason: 'not_found',
    });
  });
});

describe('buildCloudTemplateFromTwilioContent', () => {
  const NAME = `reservation_confirm_id_${SID_A.toLowerCase()}`;

  it('본문 인자는 변수가 나온 순서 — 반복된 {{1}} 은 두 번 싣는다(실측)', () => {
    const twilio = content({ types: { 'twilio/text': { body: 'Halo {{1}}, jadwal {{2}}. Sampai jumpa {{1}}' } } });
    const cloud = meta(NAME, 'id', {
      components: [{ type: 'BODY', text: 'Halo {{1}}, jadwal {{2}}. Sampai jumpa {{3}}' }],
    });
    expect(buildCloudTemplateFromTwilioContent(twilio, cloud, { '1': 'Ani', '2': '11:00' })).toEqual({
      ok: true,
      template: {
        name: NAME,
        language: 'id',
        components: [
          {
            type: 'body',
            parameters: [
              { type: 'text', text: 'Ani' },
              { type: 'text', text: '11:00' },
              { type: 'text', text: 'Ani' },
            ],
          },
        ],
      },
    });
  });

  it('Meta 템플릿의 category 를 결과에 그대로 싣는다(발송 경로 선택용)', () => {
    const twilio = content({ types: { 'twilio/text': { body: 'Promo {{1}}' } } });
    const cloud = { ...meta(NAME, 'id', { components: [{ type: 'BODY', text: 'Promo {{1}}' }] }), category: 'MARKETING' };
    const result = buildCloudTemplateFromTwilioContent(twilio, cloud, { '1': 'Ani' });
    expect(result).toMatchObject({ ok: true, template: { name: NAME, category: 'MARKETING' } });
  });

  it('번호가 10 을 넘어도 번호순이 아니라 나온 순서다', () => {
    const twilio = content({ types: { 'twilio/text': { body: '{{10}} lalu {{2}}' } } });
    const cloud = meta(NAME, 'id', { components: [{ type: 'BODY', text: '{{1}} lalu {{2}}' }] });
    const result = buildCloudTemplateFromTwilioContent(twilio, cloud, { '2': 'dua', '10': 'sepuluh' });
    expect(result.ok && result.template.components?.[0].parameters).toEqual([
      { type: 'text', text: 'sepuluh' },
      { type: 'text', text: 'dua' },
    ]);
  });

  it('URL 버튼의 Twilio 변수는 Meta 버튼 인자 하나 — index 는 전체 버튼 중 자리(실측 31/31)', () => {
    const twilio = content({
      types: {
        'twilio/call-to-action': {
          body: 'Halo {{1}}',
          actions: [
            { type: 'PHONE_NUMBER', title: 'Telepon', phone: '+620000000000' },
            { type: 'URL', title: 'Situs', url: 'https://example.com/static' },
            { type: 'URL', title: 'Detail', url: 'https://example.com/{{2}}' },
          ],
        },
      },
    });
    const cloud = meta(NAME, 'id', {
      components: [
        { type: 'BODY', text: 'Halo {{1}}' },
        {
          type: 'BUTTONS',
          buttons: [
            { type: 'PHONE_NUMBER', text: 'Telepon' },
            { type: 'URL', text: 'Situs', url: 'https://example.com/static' },
            { type: 'URL', text: 'Detail', url: 'https://example.com/{{1}}' },
          ],
        },
      ],
    });
    const result = buildCloudTemplateFromTwilioContent(twilio, cloud, { '1': 'Ani', '2': 'booking/42' });
    expect(result.ok && result.template.components).toEqual([
      { type: 'body', parameters: [{ type: 'text', text: 'Ani' }] },
      { type: 'button', sub_type: 'url', index: '2', parameters: [{ type: 'text', text: 'booking/42' }] },
    ]);
  });

  it('미디어 헤더는 Meta 형식대로, URL 의 변수를 채워 link 로', () => {
    const twilio = content({
      types: { 'twilio/media': { body: 'Promo {{1}}', media: ['https://cdn.example.com/{{2}}.pdf'] } },
    });
    const cloud = meta(NAME, 'id', {
      components: [
        { type: 'HEADER', format: 'DOCUMENT' },
        { type: 'BODY', text: 'Promo {{1}}' },
      ],
    });
    const result = buildCloudTemplateFromTwilioContent(twilio, cloud, { '1': 'Desember', '2': 'brosur' });
    expect(result.ok && result.template.components).toEqual([
      { type: 'header', parameters: [{ type: 'document', document: { link: 'https://cdn.example.com/brosur.pdf' } }] },
      { type: 'body', parameters: [{ type: 'text', text: 'Desember' }] },
    ]);
  });

  it('빠른 답장은 Twilio 의 id 를 payload 로 — id 없는 버튼은 건너뛴다', () => {
    const twilio = content({
      types: {
        'twilio/quick-reply': {
          body: 'Datang?',
          actions: [{ id: 'confirm_yes', title: 'Ya' }, { title: 'Tidak' }],
        },
      },
    });
    const cloud = meta(NAME, 'id', {
      components: [
        { type: 'BODY', text: 'Datang?' },
        { type: 'BUTTONS', buttons: [{ type: 'QUICK_REPLY', text: 'Ya' }, { type: 'QUICK_REPLY', text: 'Tidak' }] },
      ],
    });
    const result = buildCloudTemplateFromTwilioContent(twilio, cloud, {});
    expect(result.ok && result.template.components).toEqual([
      { type: 'button', sub_type: 'quick_reply', index: '0', parameters: [{ type: 'payload', payload: 'confirm_yes' }] },
    ]);
  });

  it('twilio/card 는 title 이 본문이고, whatsapp/card 는 body · 헤더 텍스트를 쓴다', () => {
    const card = content({ types: { 'twilio/card': { title: 'Halo {{1}}', subtitle: 'MyDerma', media: ['https://cdn.example.com/a.jpg'] } } });
    const cardMeta = meta(NAME, 'id', {
      components: [
        { type: 'HEADER', format: 'IMAGE' },
        { type: 'BODY', text: 'Halo {{1}}' },
        { type: 'FOOTER', text: 'MyDerma' },
      ],
    });
    expect(buildCloudTemplateFromTwilioContent(card, cardMeta, { '1': 'Ani' })).toEqual({
      ok: true,
      template: {
        name: NAME,
        language: 'id',
        components: [
          { type: 'header', parameters: [{ type: 'image', image: { link: 'https://cdn.example.com/a.jpg' } }] },
          { type: 'body', parameters: [{ type: 'text', text: 'Ani' }] },
        ],
      },
    });

    const waCard = content({ types: { 'whatsapp/card': { header_text: 'Untuk {{2}}', body: 'Halo {{1}}' } } });
    const waMeta = meta(NAME, 'id', {
      components: [
        { type: 'HEADER', format: 'TEXT', text: 'Untuk {{1}}' },
        { type: 'BODY', text: 'Halo {{1}}' },
      ],
    });
    const result = buildCloudTemplateFromTwilioContent(waCard, waMeta, { '1': 'Ani', '2': 'Budi' });
    expect(result.ok && result.template.components).toEqual([
      { type: 'header', parameters: [{ type: 'text', text: 'Budi' }] },
      { type: 'body', parameters: [{ type: 'text', text: 'Ani' }] },
    ]);
  });

  it('코드 복사 버튼은 Twilio 의 code 를 싣는다', () => {
    const twilio = content({
      types: { 'twilio/call-to-action': { body: 'Kode', actions: [{ type: 'COPY_CODE', title: 'Salin', code: 'DES{{1}}' }] } },
    });
    const cloud = meta(NAME, 'id', {
      components: [{ type: 'BODY', text: 'Kode' }, { type: 'BUTTONS', buttons: [{ type: 'COPY_CODE' }] }],
    });
    const result = buildCloudTemplateFromTwilioContent(twilio, cloud, { '1': '26' });
    expect(result.ok && result.template.components).toEqual([
      { type: 'button', sub_type: 'copy_code', index: '0', parameters: [{ type: 'coupon_code', coupon_code: 'DES26' }] },
    ]);
  });

  it('변수 · 버튼이 없는 템플릿은 구성 요소 없이(빈 배열 — 번호순 기본값으로 떨어지지 않는다)', () => {
    const twilio = content({ types: { 'twilio/text': { body: 'Terima kasih' } } });
    expect(buildCloudTemplateFromTwilioContent(twilio, meta(NAME, 'id', { components: [{ type: 'BODY', text: 'Terima kasih' }] }), {
      '1': 'ignored',
    })).toEqual({ ok: true, template: { name: NAME, language: 'id', components: [] } });
    expect(buildCloudTemplateFromTwilioContent(twilio, meta(NAME), {})).toEqual({
      ok: true,
      template: { name: NAME, language: 'id', components: [] },
    });
  });

  it('빈 문자열 값은 그대로 싣는다(비었는지는 Meta 가 판정)', () => {
    const twilio = content({ types: { 'twilio/text': { body: 'Halo {{1}}' } } });
    const result = buildCloudTemplateFromTwilioContent(twilio, meta(NAME, 'id', { components: [{ type: 'BODY', text: 'Halo {{1}}' }] }), {
      '1': '',
    });
    expect(result.ok && result.template.components?.[0].parameters).toEqual([{ type: 'text', text: '' }]);
  });

  describe('만들지 않는 경우(보내지 않는다)', () => {
    const body = (text: string) => meta(NAME, 'id', { components: [{ type: 'BODY', text }] });

    it.each([
      ['대응하지 않는 종류', { 'twilio/list-picker': { body: 'x' } }, body('x'), {}, /대응하지 않는 Twilio 종류/],
      ['종류가 둘', { 'twilio/text': { body: 'x' }, 'twilio/media': { body: 'x', media: ['https://a'] } }, body('x'), {}, /대응하지 않는/],
      ['종류 없음', {}, body('x'), {}, /없음/],
      ['본문 인자 수가 다름', { 'twilio/text': { body: '{{1}}' } }, body('{{1}} {{2}}'), { '1': 'a' }, /본문 인자 수/],
      ['본문 변수 누락', { 'twilio/text': { body: '{{1}} {{2}}' } }, body('{{1}} {{2}}'), { '1': 'a' }, /\{\{2\}\} 가 비었다/],
    ])('%s', (_label, types, cloud, variables, reason) => {
      const result = buildCloudTemplateFromTwilioContent({ types }, cloud, variables);
      expect(result.ok).toBe(false);
      expect(!result.ok && result.reason).toMatch(reason);
    });

    it('NAMED 형식 템플릿', () => {
      const result = buildCloudTemplateFromTwilioContent(
        { types: { 'twilio/text': { body: 'x' } } },
        meta(NAME, 'id', { parameter_format: 'NAMED', components: [{ type: 'BODY', text: 'x' }] }),
        {},
      );
      expect(!result.ok && result.reason).toMatch(/NAMED/);
    });

    it('Meta 헤더가 미디어인데 Twilio 미디어가 없거나 URL 변수가 비었다', () => {
      const header = meta(NAME, 'id', { components: [{ type: 'HEADER', format: 'IMAGE' }] });
      expect(buildCloudTemplateFromTwilioContent({ types: { 'twilio/text': { body: '' } } }, header, {}).ok).toBe(false);
      expect(
        buildCloudTemplateFromTwilioContent({ types: { 'twilio/media': { body: '', media: ['https://a/{{1}}.jpg'] } } }, header, {}).ok,
      ).toBe(false);
    });

    it('헤더 텍스트 인자 수가 다르거나 값이 비었다', () => {
      const header = meta(NAME, 'id', { components: [{ type: 'HEADER', format: 'TEXT', text: 'Untuk {{1}}' }] });
      expect(buildCloudTemplateFromTwilioContent({ types: { 'whatsapp/card': { body: '' } } }, header, {}).ok).toBe(false);
      expect(buildCloudTemplateFromTwilioContent({ types: { 'whatsapp/card': { body: '', header_text: '{{3}}' } } }, header, {}).ok).toBe(false);
    });

    it('Meta URL 버튼에 인자가 있는데 Twilio URL 에 변수가 없거나 값이 비었다', () => {
      const cloud = meta(NAME, 'id', {
        components: [{ type: 'BUTTONS', buttons: [{ type: 'URL', url: 'https://example.com/{{1}}' }] }],
      });
      const staticUrl = { 'twilio/call-to-action': { body: '', actions: [{ type: 'URL', url: 'https://example.com/x' }] } };
      const noAction = { 'twilio/call-to-action': { body: '' } };
      const withVar = { 'twilio/call-to-action': { body: '', actions: [{ type: 'URL', url: 'https://example.com/{{4}}' }] } };
      expect(buildCloudTemplateFromTwilioContent({ types: staticUrl }, cloud, {}).ok).toBe(false);
      expect(buildCloudTemplateFromTwilioContent({ types: noAction }, cloud, {}).ok).toBe(false);
      expect(buildCloudTemplateFromTwilioContent({ types: withVar }, cloud, {}).ok).toBe(false);
    });

    it('코드 복사 버튼인데 Twilio 에 code 가 없다', () => {
      const cloud = meta(NAME, 'id', { components: [{ type: 'BUTTONS', buttons: [{ type: 'COPY_CODE' }] }] });
      expect(buildCloudTemplateFromTwilioContent({ types: { 'twilio/call-to-action': { body: '' } } }, cloud, {}).ok).toBe(false);
    });
  });
});
