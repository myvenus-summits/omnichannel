import { createTwilioMigratedTemplateResolver, type TemplateResolverCredentials } from './template-resolver';

const SID = 'HX0123456789abcdef0123456789abcdef';
const OTHER_SID = 'HXfedcba9876543210fedcba9876543210';
const META_NAME = `reservation_confirm_id_${SID.toLowerCase()}`;
const CONTEXT = { channelConfigId: 7, clinicId: 3 };
const CREDS: TemplateResolverCredentials = {
  twilio: { accountSid: 'ACtest', authToken: 'secret' },
  whatsappCloud: { accessToken: 'EAAtoken', messagingAccountId: '2158', graphApiVersion: 'v23.0' },
};

function twilioRow(sid: string, body = 'Halo {{1}}, {{2}}. Sampai jumpa {{1}}') {
  return {
    sid,
    language: 'id',
    types: { 'twilio/text': { body } },
    approval_requests: { name: 'reservation_confirm_id', status: 'approved' },
  };
}

function metaRow(name = META_NAME, text = 'Halo {{1}}, {{2}}. Sampai jumpa {{3}}') {
  return { id: '99', name, language: 'id', status: 'APPROVED', components: [{ type: 'BODY', text }] };
}

type Route = (url: string, init?: RequestInit) => { status?: number; body: unknown } | Promise<{ status?: number; body: unknown }>;

function fakeFetch(routes: { twilio: Route; graph: Route }) {
  const calls: Array<{ url: string; auth: string | null }> = [];
  const impl = jest.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const headers = new Headers(init?.headers);
    calls.push({ url, auth: headers.get('authorization') });
    const route = url.startsWith('https://content.twilio.com') ? routes.twilio : routes.graph;
    const { status = 200, body } = await route(url, init);
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  });
  return { impl: impl as unknown as typeof fetch, calls };
}

function okRoutes(twilioRows = [twilioRow(SID)], metaRows = [metaRow()]) {
  return fakeFetch({
    twilio: () => ({ body: { contents: twilioRows, meta: { next_page_url: null } } }),
    graph: () => ({ body: { data: metaRows } }),
  });
}

describe('createTwilioMigratedTemplateResolver', () => {
  let clock: number;
  const now = () => clock;
  beforeEach(() => {
    clock = 1_000_000;
  });

  it('ContentSid → Cloud 템플릿(변수 나온 순서) — 자격증명은 채널 값으로 부른다', async () => {
    const { impl, calls } = okRoutes();
    const getCredentials = jest.fn().mockResolvedValue(CREDS);
    const resolve = createTwilioMigratedTemplateResolver({ getCredentials, fetchImpl: impl, now });

    await expect(resolve(SID, { '1': 'Ani', '2': '11:00' }, CONTEXT)).resolves.toEqual({
      name: META_NAME,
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
    });
    expect(getCredentials).toHaveBeenCalledWith(CONTEXT);
    expect(calls[0].url).toBe('https://content.twilio.com/v2/ContentAndApprovals?PageSize=500');
    expect(calls[0].auth).toBe(`Basic ${Buffer.from('ACtest:secret').toString('base64')}`);
    expect(calls[1].url).toMatch(/^https:\/\/graph\.facebook\.com\/v23\.0\/2158\/message_templates\?fields=[^&]*components[^&]*&limit=100$/);
    expect(calls[1].auth).toBe('Bearer EAAtoken');
  });

  it('Meta 목록의 category 를 결과에 싣는다(어댑터가 발송 경로를 고른다) — 없으면 싣지 않는다', async () => {
    const withCategory = { ...metaRow(), category: 'MARKETING' };
    const resolveA = createTwilioMigratedTemplateResolver({
      getCredentials: () => CREDS,
      fetchImpl: okRoutes([twilioRow(SID)], [withCategory]).impl,
      now,
    });
    await expect(resolveA(SID, { '1': 'Ani', '2': '11:00' }, CONTEXT)).resolves.toMatchObject({
      name: META_NAME,
      category: 'MARKETING',
    });

    const resolveB = createTwilioMigratedTemplateResolver({ getCredentials: () => CREDS, fetchImpl: okRoutes().impl, now });
    const plain = await resolveB(SID, { '1': 'Ani', '2': '11:00' }, CONTEXT);
    expect(plain).not.toBeNull();
    expect(plain).not.toHaveProperty('category');
  });

  it('두 번째부터는 캐시 — 수명이 지나면 다시 읽는다', async () => {
    const { impl, calls } = okRoutes();
    const resolve = createTwilioMigratedTemplateResolver({ getCredentials: () => CREDS, fetchImpl: impl, now, cacheTtlMs: 60_000 });
    await resolve(SID, { '1': 'a', '2': 'b' }, CONTEXT);
    await resolve(SID, { '1': 'c', '2': 'd' }, CONTEXT);
    expect(calls).toHaveLength(2);
    clock += 60_000;
    await resolve(SID, { '1': 'e', '2': 'f' }, CONTEXT);
    expect(calls).toHaveLength(4);
  });

  it('동시에 와도 목록은 한 번씩만 읽는다', async () => {
    const { impl, calls } = okRoutes();
    const resolve = createTwilioMigratedTemplateResolver({ getCredentials: () => CREDS, fetchImpl: impl, now });
    const results = await Promise.all([1, 2, 3].map(() => resolve(SID, { '1': 'a', '2': 'b' }, CONTEXT)));
    expect(results.every((r) => r?.name === META_NAME)).toBe(true);
    expect(calls).toHaveLength(2);
  });

  it('캐시에 없는 ContentSid 는 캐시가 missRefresh 만큼 묵었으면 한 번 더 읽는다(방금 만든 템플릿)', async () => {
    let twilioRows = [twilioRow(OTHER_SID)];
    const { impl, calls } = fakeFetch({
      twilio: () => ({ body: { contents: twilioRows } }),
      graph: () => ({ body: { data: [metaRow()] } }),
    });
    const onMiss = jest.fn();
    const resolve = createTwilioMigratedTemplateResolver({ getCredentials: () => CREDS, fetchImpl: impl, now, missRefreshMs: 60_000, onMiss });

    // 막 읽은 캐시 → 다시 읽지 않고 없음
    await expect(resolve(SID, {}, CONTEXT)).resolves.toBeNull();
    expect(calls).toHaveLength(1);
    expect(onMiss).toHaveBeenLastCalledWith({ templateId: SID, context: CONTEXT, reason: 'Twilio 계정에 그 ContentSid 가 없다' });

    twilioRows = [twilioRow(OTHER_SID), twilioRow(SID)];
    clock += 60_000;
    await expect(resolve(SID, { '1': 'a', '2': 'b' }, CONTEXT)).resolves.toMatchObject({ name: META_NAME });
    expect(calls.filter((c) => c.url.includes('twilio'))).toHaveLength(2);
  });

  it('Cloud 쪽에 대응이 없으면 묵은 캐시를 한 번 새로 읽고, 그래도 없으면 null + onMiss(변수 값은 싣지 않는다)', async () => {
    const { impl, calls } = okRoutes([twilioRow(SID)], [metaRow('unrelated_template')]);
    const onMiss = jest.fn();
    const resolve = createTwilioMigratedTemplateResolver({ getCredentials: () => CREDS, fetchImpl: impl, now, missRefreshMs: 0, onMiss });
    await expect(resolve(SID, { '1': 'Ani Rahma', '2': '11:00' }, CONTEXT)).resolves.toBeNull();
    expect(calls.filter((c) => c.url.includes('graph'))).toHaveLength(2);
    const reason: string = onMiss.mock.calls[0][0].reason;
    expect(reason).toMatch(/대응 템플릿이 없다\(심사 이름 reservation_confirm_id\)/);
    expect(JSON.stringify(onMiss.mock.calls)).not.toMatch(/Ani Rahma|11:00/);
  });

  it('인자를 만들 수 없으면(Meta 와 개수가 다름) null + 템플릿 이름 · 사유', async () => {
    const { impl } = okRoutes([twilioRow(SID, 'Halo {{1}}')], [metaRow(META_NAME, 'Halo {{1}} {{2}}')]);
    const onMiss = jest.fn();
    const resolve = createTwilioMigratedTemplateResolver({ getCredentials: () => CREDS, fetchImpl: impl, now, onMiss });
    await expect(resolve(SID, { '1': 'a' }, CONTEXT)).resolves.toBeNull();
    expect(onMiss.mock.calls[0][0].reason).toBe(`${META_NAME}: 본문 인자 수가 다르다(Meta 2 · Twilio 1)`);
  });

  it.each([
    ['자격증명 없음', null, /Twilio 자격증명이 없다/],
    ['Twilio 없음', { whatsappCloud: CREDS.whatsappCloud }, /Twilio 자격증명이 없다/],
    ['Twilio 토큰 빈 값', { ...CREDS, twilio: { accountSid: 'ACtest', authToken: '' } }, /Twilio 자격증명이 없다/],
    ['messagingAccountId 없음', { ...CREDS, whatsappCloud: { accessToken: 'EAAtoken' } }, /messagingAccountId/],
    ['Cloud 토큰 없음', { ...CREDS, whatsappCloud: { messagingAccountId: '2158' } }, /Cloud 토큰/],
  ])('%s → 부르지 않고 null', async (_label, creds, reason) => {
    const { impl, calls } = okRoutes();
    const onMiss = jest.fn();
    const resolve = createTwilioMigratedTemplateResolver({ getCredentials: () => creds as TemplateResolverCredentials | null, fetchImpl: impl, now, onMiss });
    await expect(resolve(SID, {}, CONTEXT)).resolves.toBeNull();
    expect(calls).toHaveLength(0);
    expect(onMiss.mock.calls[0][0].reason).toMatch(reason);
  });

  it('Twilio 목록을 못 읽으면 예외("대응 없음"과 구분) — 읽어 둔 목록이 있으면 그것으로 계속', async () => {
    let twilioStatus = 401;
    const { impl } = fakeFetch({
      twilio: () => ({ status: twilioStatus, body: twilioStatus === 200 ? { contents: [twilioRow(SID)] } : { message: 'auth' } }),
      graph: () => ({ body: { data: [metaRow()] } }),
    });
    const resolve = createTwilioMigratedTemplateResolver({ getCredentials: () => CREDS, fetchImpl: impl, now, cacheTtlMs: 1000 });
    await expect(resolve(SID, { '1': 'a', '2': 'b' }, CONTEXT)).rejects.toThrow('Twilio Content 목록 조회 실패(HTTP 401)');

    twilioStatus = 200;
    await expect(resolve(SID, { '1': 'a', '2': 'b' }, CONTEXT)).resolves.toMatchObject({ name: META_NAME });

    twilioStatus = 500;
    clock += 1000;
    await expect(resolve(SID, { '1': 'a', '2': 'b' }, CONTEXT)).resolves.toMatchObject({ name: META_NAME });
  });

  it('Graph 목록을 못 읽으면 예외(코드 포함)', async () => {
    const { impl } = fakeFetch({
      twilio: () => ({ body: { contents: [twilioRow(SID)] } }),
      graph: () => ({ status: 400, body: { error: { code: 100, message: 'missing permissions' } } }),
    });
    const resolve = createTwilioMigratedTemplateResolver({ getCredentials: () => CREDS, fetchImpl: impl, now });
    await expect(resolve(SID, {}, CONTEXT)).rejects.toThrow('Cloud 템플릿 목록 조회 실패(HTTP 400 · code 100)');
  });

  it('두 목록 모두 다음 쪽을 따라간다', async () => {
    const { impl, calls } = fakeFetch({
      twilio: (url) =>
        url.includes('Page=1')
          ? { body: { contents: [twilioRow(SID)], meta: { next_page_url: null } } }
          : { body: { contents: [twilioRow(OTHER_SID)], meta: { next_page_url: 'https://content.twilio.com/v2/ContentAndApprovals?Page=1' } } },
      graph: (url) =>
        url.includes('after=c1')
          ? { body: { data: [metaRow()] } }
          : { body: { data: [metaRow('other')], paging: { next: 'https://graph.facebook.com/v23.0/2158/message_templates?after=c1' } } },
    });
    const resolve = createTwilioMigratedTemplateResolver({ getCredentials: () => CREDS, fetchImpl: impl, now });
    await expect(resolve(SID, { '1': 'a', '2': 'b' }, CONTEXT)).resolves.toMatchObject({ name: META_NAME });
    expect(calls).toHaveLength(4);
  });

  it('끝없이 다음 쪽을 주어도 20쪽에서 멈춘다', async () => {
    const { impl, calls } = fakeFetch({
      twilio: () => ({ body: { contents: [twilioRow(SID)], meta: { next_page_url: 'https://content.twilio.com/v2/ContentAndApprovals?Page=x' } } }),
      graph: () => ({ body: { data: [metaRow()], paging: { next: 'https://graph.facebook.com/v23.0/2158/message_templates?after=x' } } }),
    });
    const resolve = createTwilioMigratedTemplateResolver({ getCredentials: () => CREDS, fetchImpl: impl, now });
    await expect(resolve(SID, { '1': 'a', '2': 'b' }, CONTEXT)).resolves.toMatchObject({ name: META_NAME });
    expect(calls.filter((c) => c.url.includes('twilio'))).toHaveLength(20);
    expect(calls.filter((c) => c.url.includes('graph'))).toHaveLength(20);
  });

  it('메시징 계정 · Twilio 계정이 다르면 캐시를 따로 쓴다', async () => {
    const { impl, calls } = okRoutes();
    const credsFor = (ctx: { channelConfigId: number | null }) =>
      ctx.channelConfigId === 1
        ? CREDS
        : { twilio: { accountSid: 'ACother', authToken: 'x' }, whatsappCloud: { accessToken: 't', messagingAccountId: '3000' } };
    const resolve = createTwilioMigratedTemplateResolver({ getCredentials: credsFor, fetchImpl: impl, now });
    await resolve(SID, { '1': 'a', '2': 'b' }, { channelConfigId: 1, clinicId: 1 });
    await resolve(SID, { '1': 'a', '2': 'b' }, { channelConfigId: 2, clinicId: 2 });
    expect(calls).toHaveLength(4);
    expect(calls[3].url).toMatch(/graph\.facebook\.com\/v21\.0\/3000\//);
  });
});
