import Twilio from 'twilio';
import { toMetaTemplateName } from './meta-template-name';
import { TwilioTemplateManager, type TwilioClient } from './twilio-template-manager';
import { TemplateCredentialError, TemplateProviderError } from './types';

/**
 * Twilio 쪽 동작. MW `wa-template.service.spec.ts` 의 케이스를 포트 모양으로 옮겼다(MW-182 · 184 · 203 · 208 · 269).
 * 호스트 몫(자격증명 고르기 · 글로벌 폴백 · 이미지 URL 신뢰 판정 · 409 변환)은 여기서 보지 않는다.
 */

const SID = 'HXaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';

function mockClient() {
  const ctx = {
    fetch: jest.fn(),
    remove: jest.fn(),
    approvalCreate: { create: jest.fn() },
    approvalFetchResult: { fetch: jest.fn() },
    approvalFetch: jest.fn(),
  };
  ctx.approvalFetch.mockReturnValue(ctx.approvalFetchResult);
  const contents = Object.assign(jest.fn(() => ctx), { create: jest.fn() });
  const client = {
    content: {
      v1: { contents },
      v2: {
        contents: { list: jest.fn() },
        contentAndApprovals: { list: jest.fn() },
      },
    },
  };
  const manager = new TwilioTemplateManager(
    { provider: 'twilio', accountSid: 'AC00000000000000000000000000000000', authToken: 'token' },
    { client: client as unknown as TwilioClient },
  );
  return { client, ctx, contents, manager };
}

const restError = (status: number, code?: number, message = 'Twilio error') =>
  Object.assign(new Error(message), { status, ...(code ? { code } : {}) });

describe('TwilioTemplateManager — 이름 정규화 (MW-182)', () => {
  it('목록 · 단건 · 생성 모두 friendlyName 이 null 이면 빈 문자열', async () => {
    const { client, ctx, contents, manager } = mockClient();
    const row = { sid: SID, friendlyName: null, language: 'en', types: { 'twilio/text': { body: 'Hi' } }, variables: null };
    client.content.v2.contentAndApprovals.list.mockResolvedValue([row]);
    client.content.v2.contents.list.mockResolvedValue([row]);
    ctx.fetch.mockResolvedValue(row);
    ctx.approvalFetchResult.fetch.mockResolvedValue({ whatsapp: { status: 'approved' } });
    contents.create.mockResolvedValue(row);

    expect((await manager.list())[0].name).toBe('');
    expect((await manager.list({ approvedOnly: true }))[0].name).toBe('');
    expect((await manager.get(SID))?.name).toBe('');
    expect((await manager.create({ name: 'x', language: 'en', body: 'Hi' })).template.name).toBe('');
  });

  it('types 가 null 이어도 본문은 빈 문자열 · 변수는 빈 객체', async () => {
    const { client, manager } = mockClient();
    client.content.v2.contentAndApprovals.list.mockResolvedValue([{ sid: SID, friendlyName: 'a', types: null }]);
    const [template] = await manager.list();
    expect(template).toMatchObject({ body: '', variables: {}, raw: {} });
  });
});

describe('TwilioTemplateManager — 전체 목록 (MW-269)', () => {
  it('최신순(SortByDate=DESC)으로 받고 검색어 · 상한을 그대로 넘긴다', async () => {
    const { client, manager } = mockClient();
    client.content.v2.contentAndApprovals.list.mockResolvedValue([]);
    await manager.list({ search: 'visit', limit: 200 });
    expect(client.content.v2.contentAndApprovals.list).toHaveBeenCalledWith({
      contentName: 'visit',
      limit: 200,
      sortByDate: 'DESC',
    });
  });

  it('상한이 없으면 쪽 크기 500 으로 받는다 — 50개씩 나뉘면 쪽 경계에서 행이 빠진다 (MV-1028)', async () => {
    const { client, manager } = mockClient();
    client.content.v2.contentAndApprovals.list.mockResolvedValue([]);
    await manager.list();
    expect(client.content.v2.contentAndApprovals.list).toHaveBeenCalledWith({ pageSize: 500, sortByDate: 'DESC' });
  });

  it('승인 목록도 상한이 있으면 상한만 넘긴다 (MV-1028)', async () => {
    const { client, manager } = mockClient();
    client.content.v2.contents.list.mockResolvedValue([]);
    await manager.list({ approvedOnly: true, limit: 200 });
    expect(client.content.v2.contents.list).toHaveBeenCalledWith({
      channelEligibility: ['whatsapp:approved'],
      limit: 200,
    });
  });

  it('정렬 값이 거부되면(400) 정렬 없이 한 번 더 받는다', async () => {
    const { client, manager } = mockClient();
    client.content.v2.contentAndApprovals.list
      .mockRejectedValueOnce(restError(400))
      .mockResolvedValueOnce([{ sid: SID, friendlyName: 'a' }]);
    const list = await manager.list();
    expect(list).toHaveLength(1);
    expect(client.content.v2.contentAndApprovals.list).toHaveBeenLastCalledWith({ pageSize: 500 });
  });

  it('400 이 아닌 실패는 다시 부르지 않고 TemplateProviderError 로 올린다', async () => {
    const { client, manager } = mockClient();
    client.content.v2.contentAndApprovals.list.mockRejectedValue(restError(500, undefined, 'boom'));
    await expect(manager.list()).rejects.toMatchObject({ name: 'TemplateProviderError', httpStatus: 500, message: 'boom' });
    expect(client.content.v2.contentAndApprovals.list).toHaveBeenCalledTimes(1);
  });

  it('목록에 심사 정보가 없으면 unsubmitted, 있으면 상태 · 분류 · 사유를 읽는다', async () => {
    const { client, manager } = mockClient();
    client.content.v2.contentAndApprovals.list.mockResolvedValue([
      { sid: 'HX1', friendlyName: 'a' },
      { sid: 'HX2', friendlyName: 'b', approvalRequests: { whatsapp: { status: 'rejected', category: 'MARKETING', rejection_reason: 'bad' } } },
    ]);
    const [a, b] = await manager.list();
    expect(a.review).toEqual({ status: 'unsubmitted' });
    expect(b.review).toEqual({ status: 'rejected', providerStatus: 'rejected', category: 'MARKETING', rejectionReason: 'bad' });
  });

  it('승인 목록은 whatsapp:approved 로 거르고 헤더 이미지 · 변수를 꺼낸다', async () => {
    const { client, manager } = mockClient();
    client.content.v2.contents.list.mockResolvedValue([
      {
        sid: SID,
        friendlyName: 'promo',
        language: 'id',
        variables: { '1': 'Budi', '2': 3 },
        types: { 'twilio/media': { body: 'Halo {{1}}', media: ['https://cdn.example.com/a.png'] } },
      },
    ]);
    const [template] = await manager.list({ approvedOnly: true, search: 'pro' });
    expect(client.content.v2.contents.list).toHaveBeenCalledWith({
      channelEligibility: ['whatsapp:approved'],
      contentName: 'pro',
      pageSize: 500,
    });
    expect(template).toMatchObject({
      body: 'Halo {{1}}',
      variables: { '1': 'Budi', '2': '3' },
      headerImageUrl: 'https://cdn.example.com/a.png',
      review: { status: 'approved' },
    });
  });
});

describe('TwilioTemplateManager — 심사 상태 (MW-184)', () => {
  it('whatsapp 객체에서 읽고, received 는 submitted 로 바꾸되 원래 값을 남긴다', async () => {
    const { ctx, manager } = mockClient();
    ctx.approvalFetchResult.fetch.mockResolvedValue({ whatsapp: { status: 'received', category: 'UTILITY' } });
    await expect(manager.getReview(SID)).resolves.toEqual({
      status: 'submitted',
      providerStatus: 'received',
      category: 'UTILITY',
    });
  });

  it('rejected 면 사유까지 — camelCase 변형도 받는다', async () => {
    const { ctx, manager } = mockClient();
    ctx.approvalFetchResult.fetch.mockResolvedValue({ whatsapp: { status: 'rejected', rejectionReason: 'INVALID_FORMAT' } });
    await expect(manager.getReview(SID)).resolves.toMatchObject({ status: 'rejected', rejectionReason: 'INVALID_FORMAT' });
  });

  it.each([
    ['404', restError(404)],
    ['20404', Object.assign(new Error('nf'), { code: 20404 })],
  ])('%s 는 미제출', async (_label, error) => {
    const { ctx, manager } = mockClient();
    ctx.approvalFetchResult.fetch.mockRejectedValue(error);
    await expect(manager.getReview(SID)).resolves.toEqual({ status: 'unsubmitted' });
  });

  it('그 밖의 Twilio 오류는 TemplateProviderError (호스트가 "확인 불가"로 접는다)', async () => {
    const { ctx, manager } = mockClient();
    ctx.approvalFetchResult.fetch.mockRejectedValue(restError(503));
    await expect(manager.getReview(SID)).rejects.toBeInstanceOf(TemplateProviderError);
  });

  it('TypeError 는 삼키지도 바꾸지도 않는다 (MW-184 재발 방지)', async () => {
    const { ctx, manager } = mockClient();
    const bug = new TypeError("Cannot read properties of undefined (reading 'status')");
    ctx.approvalFetchResult.fetch.mockRejectedValue(bug);
    await expect(manager.getReview(SID)).rejects.toBe(bug);
  });

  it.each([
    ['whatsapp 필드 없음', {}],
    ['null 응답', null],
    ['status 가 숫자', { whatsapp: { status: 3 } }],
  ])('%s → unknown', async (_label, response) => {
    const { ctx, manager } = mockClient();
    ctx.approvalFetchResult.fetch.mockResolvedValue(response);
    await expect(manager.getReview(SID)).resolves.toEqual({ status: 'unknown' });
  });

  it('모르는 상태 값은 unknown + 원래 값', async () => {
    const { ctx, manager } = mockClient();
    ctx.approvalFetchResult.fetch.mockResolvedValue({ whatsapp: { status: 'brand_new_state' } });
    await expect(manager.getReview(SID)).resolves.toEqual({ status: 'unknown', providerStatus: 'brand_new_state' });
  });
});

describe('TwilioTemplateManager — 인증 실패 (MW-208)', () => {
  const auth = restError(401, 20003, 'Authenticate');

  it.each([
    ['list', (m: TwilioTemplateManager, c: ReturnType<typeof mockClient>) => { c.client.content.v2.contentAndApprovals.list.mockRejectedValue(auth); return m.list(); }],
    ['list approvedOnly', (m: TwilioTemplateManager, c: ReturnType<typeof mockClient>) => { c.client.content.v2.contents.list.mockRejectedValue(auth); return m.list({ approvedOnly: true }); }],
    ['get', (m: TwilioTemplateManager, c: ReturnType<typeof mockClient>) => { c.ctx.fetch.mockRejectedValue(auth); return m.get(SID); }],
    ['create', (m: TwilioTemplateManager, c: ReturnType<typeof mockClient>) => { c.contents.create.mockRejectedValue(auth); return m.create({ name: 'a', language: 'en', body: 'b' }); }],
    ['delete', (m: TwilioTemplateManager, c: ReturnType<typeof mockClient>) => { c.ctx.remove.mockRejectedValue(auth); return m.delete(SID); }],
    ['submitForReview', (m: TwilioTemplateManager, c: ReturnType<typeof mockClient>) => { c.ctx.approvalCreate.create.mockRejectedValue(auth); return m.submitForReview(SID, { name: 'a', category: 'UTILITY' }); }],
    ['getReview (미제출로 삼키지 않는다)', (m: TwilioTemplateManager, c: ReturnType<typeof mockClient>) => { c.ctx.approvalFetchResult.fetch.mockRejectedValue(auth); return m.getReview(SID); }],
  ])('%s → TemplateCredentialError', async (_label, run) => {
    const c = mockClient();
    await expect(run(c.manager, c)).rejects.toBeInstanceOf(TemplateCredentialError);
  });

  it('HTTP status 없이 Twilio 코드(20003)만 와도 판정한다', async () => {
    const { client, manager } = mockClient();
    client.content.v2.contentAndApprovals.list.mockRejectedValue(Object.assign(new Error('x'), { code: 20003 }));
    await expect(manager.list()).rejects.toBeInstanceOf(TemplateCredentialError);
  });

  it('403 은 자격증명 오류가 아니다 (권한과 자격증명은 다른 문제)', async () => {
    const { client, manager } = mockClient();
    client.content.v2.contentAndApprovals.list.mockRejectedValue(restError(403, 20403, 'Forbidden'));
    const error = await manager.list().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(TemplateProviderError);
    expect(error).not.toBeInstanceOf(TemplateCredentialError);
    expect(error).toMatchObject({ httpStatus: 403, code: 20403 });
  });
});

describe('TwilioTemplateManager — 생성 요청 (MW-203 · MD-794)', () => {
  function created(types: Record<string, unknown>) {
    return { sid: SID, friendlyName: 'promo', language: 'en', variables: {}, types };
  }

  it('이미지가 없으면 twilio/text, snake_case 이름, 빈 변수는 보내지 않는다', async () => {
    const { contents, manager } = mockClient();
    contents.create.mockResolvedValue(created({ 'twilio/text': { body: 'Hi' } }));
    await manager.create({ name: 'promo', language: 'en', body: 'Hi', variables: {} });
    const payload = contents.create.mock.calls[0][0];
    expect(payload).toEqual({ friendly_name: 'promo', language: 'en', types: { 'twilio/text': { body: 'Hi' } } });
    expect(payload).not.toHaveProperty('friendlyName');
  });

  it('이미지가 있으면 twilio/media 하나만 — media 는 배열, 본문 · 변수도 함께', async () => {
    const { contents, manager } = mockClient();
    contents.create.mockResolvedValue(created({ 'twilio/media': { body: 'Hi {{1}}', media: ['https://cdn.example.com/a.png'] } }));
    const { template } = await manager.create({
      name: 'promo',
      language: 'en',
      body: 'Hi {{1}}',
      variables: { '1': 'Budi' },
      headerImageUrl: 'https://cdn.example.com/a.png',
    });
    const payload = contents.create.mock.calls[0][0];
    expect(payload.types).toEqual({ 'twilio/media': { body: 'Hi {{1}}', media: ['https://cdn.example.com/a.png'] } });
    expect(payload.variables).toEqual({ '1': 'Budi' });
    expect(template).toMatchObject({ body: 'Hi {{1}}', headerImageUrl: 'https://cdn.example.com/a.png' });
  });

  it('category 가 없으면 생성만 — 심사는 부르지 않는다', async () => {
    const { contents, ctx, manager } = mockClient();
    contents.create.mockResolvedValue(created({ 'twilio/text': { body: 'Hi' } }));
    const result = await manager.create({ name: 'promo', language: 'en', body: 'Hi' });
    expect(result.review).toEqual({ outcome: 'not_requested' });
    expect(result.template.review).toEqual({ status: 'unsubmitted' });
    expect(ctx.approvalCreate.create).not.toHaveBeenCalled();
  });

  it('category 를 주면 생성 직후 Meta 이름으로 심사를 넣는다', async () => {
    const { contents, ctx, manager } = mockClient();
    contents.create.mockResolvedValue(created({ 'twilio/text': { body: 'Hi' } }));
    ctx.approvalCreate.create.mockResolvedValue({ status: 'received' });
    const result = await manager.create({ name: 'Visit Reminder 2', language: 'en', body: 'Hi', category: 'UTILITY' });
    expect(ctx.approvalCreate.create).toHaveBeenCalledWith({ name: 'visit_reminder_2', category: 'UTILITY' });
    expect(result.review).toEqual({
      outcome: 'submitted',
      review: { status: 'submitted', providerStatus: 'received', category: 'UTILITY' },
    });
    expect(result.template.review.status).toBe('submitted');
  });

  it('심사 제출이 실패해도 만든 템플릿과 사유를 돌려준다 (던지면 호스트가 다시 만들어 중복된다)', async () => {
    const { contents, ctx, manager } = mockClient();
    contents.create.mockResolvedValue(created({ 'twilio/text': { body: 'Hi' } }));
    ctx.approvalCreate.create.mockRejectedValue(
      Object.assign(new Error('fallback'), { status: 400, response: { body: { message: 'Template name already exists' } } }),
    );
    const result = await manager.create({ name: 'promo', language: 'en', body: 'Hi', category: 'MARKETING' });
    expect(result.template.id).toBe(SID);
    expect(result.review).toEqual({ outcome: 'failed', error: 'Template name already exists' });
  });

  it('심사 응답에 status 가 없으면 pending', async () => {
    const { ctx, manager } = mockClient();
    ctx.approvalCreate.create.mockResolvedValue({});
    await expect(manager.submitForReview(SID, { name: 'a', category: 'UTILITY' })).resolves.toMatchObject({
      status: 'pending',
      providerStatus: 'pending',
    });
  });

  it('한글뿐인 이름은 ContentSid 끝 8자로 심사 이름을 만든다', async () => {
    const { ctx, manager } = mockClient();
    ctx.approvalCreate.create.mockResolvedValue({ status: 'received' });
    await manager.submitForReview('HX1234567890ABCDEF1234567890ABCDEF', { name: '재방문 감사', category: 'UTILITY' });
    expect(ctx.approvalCreate.create).toHaveBeenCalledWith({ name: 'template_90abcdef', category: 'UTILITY' });
  });
});

describe('TwilioTemplateManager — 단건 · 삭제', () => {
  it('단건은 콘텐츠와 심사 상태를 함께 준다', async () => {
    const { ctx, manager } = mockClient();
    ctx.fetch.mockResolvedValue({ sid: SID, friendlyName: 'a', language: 'en', types: { 'twilio/text': { body: 'Hi' } } });
    ctx.approvalFetchResult.fetch.mockResolvedValue({ whatsapp: { status: 'approved', category: 'UTILITY' } });
    await expect(manager.get(SID)).resolves.toMatchObject({ id: SID, body: 'Hi', review: { status: 'approved' } });
  });

  it('없는 콘텐츠는 null · 지우면 deleted · 이미 없으면 absent', async () => {
    const { ctx, manager } = mockClient();
    ctx.fetch.mockRejectedValue(restError(404, 20404));
    await expect(manager.get(SID)).resolves.toBeNull();
    ctx.remove.mockResolvedValueOnce(true).mockRejectedValueOnce(restError(404, 20404));
    await expect(manager.delete(SID)).resolves.toBe('deleted');
    await expect(manager.delete(SID)).resolves.toBe('absent');
  });

  it('삭제의 그 밖의 실패는 올린다 (콘텐츠가 살아 있을 수 있어 호스트가 기록을 지우면 안 된다)', async () => {
    const { ctx, manager } = mockClient();
    ctx.remove.mockRejectedValue(restError(429, 20429, 'Too Many Requests'));
    await expect(manager.delete(SID)).rejects.toMatchObject({ name: 'TemplateProviderError', httpStatus: 429 });
  });
});

describe('toMetaTemplateName', () => {
  it.each([
    ['Visit Reminder', 'visit_reminder'],
    ['  __Promo--2026!!  ', 'promo_2026'],
    ['재방문 감사 reminder', 'reminder'],
    ['a'.repeat(600), 'a'.repeat(512)],
  ])('%s → %s', (input, expected) => {
    expect(toMetaTemplateName(input, 'HX0000')).toBe(expected);
  });

  it('바꾸고 나서 비면 seed 끝 8자를 붙인다', () => {
    expect(toMetaTemplateName('재방문 감사', 'HXABCDEF1234567890')).toBe('template_34567890');
    expect(toMetaTemplateName('', 'lx2k9')).toBe('template_lx2k9');
  });
});

describe('twilio SDK 계약 (실제 패키지, 네트워크 없음)', () => {
  it('ContentContext 는 approvalCreate · approvalFetch · remove · fetch 를 노출한다', () => {
    const client = Twilio('AC00000000000000000000000000000000', 'token');
    const ctx = client.content.v1.contents(SID) as unknown as Record<string, unknown>;
    expect(typeof (ctx.approvalCreate as { create?: unknown }).create).toBe('function');
    expect(typeof ctx.approvalFetch).toBe('function');
    expect(typeof ctx.remove).toBe('function');
    expect(typeof ctx.fetch).toBe('function');
    expect(typeof client.content.v2.contentAndApprovals.list).toBe('function');
  });
});
