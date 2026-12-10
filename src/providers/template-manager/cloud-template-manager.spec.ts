import { WhatsAppCloudTemplateManager } from './cloud-template-manager';
import { TemplateCredentialError, TemplateInputError, TemplateProviderError } from './types';

/** Cloud API 쪽 동작. 응답 모양은 12-10 실응답(읽기 전용)과 Meta 문서에 맞췄다. */

const MA = '111';
const ROOT = 'https://graph.facebook.com/v21.0';
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 9]);

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

type Route = (url: URL, init: RequestInit) => Response | Promise<Response> | undefined;

function setup(routes: Route[], account: Partial<{ appId: string; graphApiVersion: string }> = {}) {
  const calls: Array<{ url: string; method: string; headers: Record<string, string>; body: unknown }> = [];
  const fetchImpl = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(String(input));
    calls.push({
      url: url.toString(),
      method: init.method ?? 'GET',
      headers: (init.headers ?? {}) as Record<string, string>,
      body: init.body,
    });
    for (const route of routes) {
      const response = await route(url, init);
      if (response) return response;
    }
    throw new Error(`대역에 없는 호출: ${init.method ?? 'GET'} ${url}`);
  }) as typeof fetch;
  const manager = new WhatsAppCloudTemplateManager(
    { provider: 'whatsapp_cloud', accessToken: 'tok', messagingAccountId: MA, ...account },
    { fetchImpl, now: () => 1765350000000 },
  );
  return { manager, calls };
}

const listRoute =
  (pages: unknown[][]): Route =>
  (url, init) => {
    if ((init.method ?? 'GET') !== 'GET' || url.pathname !== `/v21.0/${MA}/message_templates`) return undefined;
    const page = Number(url.searchParams.get('after') ?? '0');
    const next = page + 1 < pages.length ? `${ROOT}/${MA}/message_templates?limit=100&after=${page + 1}` : undefined;
    return json(200, { data: pages[page] ?? [], ...(next ? { paging: { next } } : {}) });
  };

const createRoute =
  (respond: (body: Record<string, unknown>) => Response): Route =>
  (url, init) =>
    init.method === 'POST' && url.pathname === `/v21.0/${MA}/message_templates`
      ? respond(JSON.parse(String(init.body)))
      : undefined;

const node = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  name: `t_${id}`,
  language: 'en',
  status: 'APPROVED',
  category: 'UTILITY',
  components: [{ type: 'BODY', text: 'Hi {{1}}', example: { body_text: [['Budi']] } }],
  rejected_reason: 'NONE',
  ...extra,
});

describe('WhatsAppCloudTemplateManager — 목록', () => {
  it('Bearer 토큰으로 읽고 next 를 따라가며, 필드에 rejected_reason 을 싣는다', async () => {
    const { manager, calls } = setup([listRoute([[node('1')], [node('2')]])]);
    const list = await manager.list();
    expect(list.map((t) => t.id)).toEqual(['1', '2']);
    expect(calls).toHaveLength(2);
    expect(calls[0].headers.authorization).toBe('Bearer tok');
    expect(new URL(calls[0].url).searchParams.get('fields')).toContain('rejected_reason');
  });

  it('본문 · 예시 변수 · 이미지 헤더 · 심사 상태를 읽고, NONE 사유는 버린다', async () => {
    const { manager } = setup([
      listRoute([
        [
          node('1', {
            components: [
              { type: 'HEADER', format: 'IMAGE', example: { header_handle: ['https://scontent.whatsapp.net/a.jpg'] } },
              { type: 'BODY', text: 'Halo {{1}} {{2}}', example: { body_text: [['Budi', '10:00']] } },
            ],
          }),
          node('2', { status: 'REJECTED', rejected_reason: 'INVALID_FORMAT' }),
          node('3', {
            parameter_format: 'NAMED',
            components: [{ type: 'BODY', text: 'Hi {{name}}', example: { body_text_named_params: [{ param_name: 'name', example: 'Ani' }] } }],
          }),
        ],
      ]),
    ]);
    const [image, rejected, named] = await manager.list();
    expect(image).toMatchObject({
      body: 'Halo {{1}} {{2}}',
      variables: { '1': 'Budi', '2': '10:00' },
      headerImageUrl: 'https://scontent.whatsapp.net/a.jpg',
      review: { status: 'approved', providerStatus: 'APPROVED', category: 'UTILITY' },
    });
    expect(image.review).not.toHaveProperty('rejectionReason');
    expect(rejected.review).toMatchObject({ status: 'rejected', rejectionReason: 'INVALID_FORMAT' });
    expect(named.variables).toEqual({ name: 'Ani' });
  });

  it.each([
    ['IN_APPEAL', 'pending'],
    ['PENDING_DELETION', 'deleted'],
    ['DISABLED', 'disabled'],
    ['PAUSED', 'paused'],
    ['LIMIT_EXCEEDED', 'unknown'],
  ])('상태 %s → %s (원래 값은 남긴다)', async (raw, mapped) => {
    const { manager } = setup([listRoute([[node('1', { status: raw })]])]);
    const [template] = await manager.list();
    expect(template.review).toMatchObject({ status: mapped, providerStatus: raw });
  });

  it('검색은 이름(대소문자 무시), approvedOnly 는 승인만, limit 은 개수만큼', async () => {
    const { manager } = setup([
      listRoute([[node('1', { name: 'Visit_Reminder' }), node('2', { name: 'promo', status: 'PENDING' }), node('3', { name: 'visit_thanks' })]]),
    ]);
    expect((await manager.list({ search: 'VISIT' })).map((t) => t.id)).toEqual(['1', '3']);
    expect((await manager.list({ approvedOnly: true })).map((t) => t.id)).toEqual(['1', '3']);
    expect((await manager.list({ limit: 1 })).map((t) => t.id)).toEqual(['1']);
  });

  it('거르지 않을 때는 limit 이 차면 다음 쪽을 읽지 않는다', async () => {
    const { manager, calls } = setup([listRoute([[node('1'), node('2')], [node('3')]])]);
    await manager.list({ limit: 2 });
    expect(calls).toHaveLength(1);
  });

  it('조회 실패는 사유를 실은 TemplateProviderError', async () => {
    const { manager } = setup([() => json(500, { error: { code: 2, message: 'Service temporarily unavailable' } })]);
    await expect(manager.list()).rejects.toMatchObject({
      name: 'TemplateProviderError',
      httpStatus: 500,
      code: 2,
      message: '[2] Service temporarily unavailable',
    });
  });

  it('네트워크 실패도 TemplateProviderError (빈 배열 아님)', async () => {
    const fetchImpl = (async () => {
      throw new Error('socket hang up');
    }) as typeof fetch;
    const manager = new WhatsAppCloudTemplateManager(
      { provider: 'whatsapp_cloud', accessToken: 'tok', messagingAccountId: MA },
      { fetchImpl },
    );
    await expect(manager.list()).rejects.toBeInstanceOf(TemplateProviderError);
  });

  it('401 · code 190 은 TemplateCredentialError', async () => {
    const { manager } = setup([() => json(401, { error: { code: 190, type: 'OAuthException', message: 'Invalid OAuth access token' } })]);
    await expect(manager.list()).rejects.toBeInstanceOf(TemplateCredentialError);
  });
});

describe('WhatsAppCloudTemplateManager — 단건 · 상태 · 삭제는 이 계정 목록에서만', () => {
  it('다른 계정의 id 는 없는 것으로 본다 — id 로 바로 읽지 않는다', async () => {
    const { manager, calls } = setup([listRoute([[node('1')]])]);
    await expect(manager.get('999')).resolves.toBeNull();
    expect(calls.every((call) => new URL(call.url).pathname === `/v21.0/${MA}/message_templates`)).toBe(true);
  });

  it('getReview 는 없으면 deleted, submitForReview 는 지금 상태를 돌려주고 없으면 404 오류', async () => {
    const { manager, calls } = setup([listRoute([[node('1', { status: 'PENDING' })]])]);
    await expect(manager.getReview('1')).resolves.toMatchObject({ status: 'pending' });
    await expect(manager.getReview('2')).resolves.toEqual({ status: 'deleted' });
    await expect(manager.submitForReview('1')).resolves.toMatchObject({ status: 'pending' });
    await expect(manager.submitForReview('2')).rejects.toMatchObject({ name: 'TemplateProviderError', httpStatus: 404 });
    expect(calls.some((call) => call.method === 'POST')).toBe(false);
  });

  it('삭제는 이름 + hsm_id 로 — 이름만 보내면 다른 언어까지 지워진다', async () => {
    const { manager, calls } = setup([
      listRoute([[node('1', { name: 'promo', language: 'id' })]]),
      (url, init) => (init.method === 'DELETE' ? json(200, { success: true }) : undefined),
    ]);
    await expect(manager.delete('1')).resolves.toBe('deleted');
    const del = calls.find((call) => call.method === 'DELETE');
    expect(del).toBeDefined();
    const params = new URL(del?.url ?? '').searchParams;
    expect(params.get('name')).toBe('promo');
    expect(params.get('hsm_id')).toBe('1');
  });

  it('목록에 없으면 DELETE 를 보내지 않고 absent', async () => {
    const { manager, calls } = setup([listRoute([[]])]);
    await expect(manager.delete('1')).resolves.toBe('absent');
    expect(calls.some((call) => call.method === 'DELETE')).toBe(false);
  });

  it('DELETE 가 없는 객체(100/33)면 absent, 그 밖의 실패는 올린다', async () => {
    const gone = setup([
      listRoute([[node('1')]]),
      (url, init) => (init.method === 'DELETE' ? json(400, { error: { code: 100, error_subcode: 33, message: 'x' } }) : undefined),
    ]);
    await expect(gone.manager.delete('1')).resolves.toBe('absent');

    const disabled = setup([
      listRoute([[node('1', { status: 'DISABLED' })]]),
      (url, init) => (init.method === 'DELETE' ? json(400, { error: { code: 100, message: 'Templates that are in a disabled status cannot be deleted' } }) : undefined),
    ]);
    await expect(disabled.manager.delete('1')).rejects.toBeInstanceOf(TemplateProviderError);
  });
});

describe('WhatsAppCloudTemplateManager — 생성', () => {
  it('Meta 이름 · 분류 · 본문 예시(body_text 이중 배열)를 보내고 분류 자동 변경은 기본으로 싣지 않는다', async () => {
    const { manager, calls } = setup([createRoute(() => json(200, { id: '555', status: 'PENDING', category: 'UTILITY' }))]);
    const result = await manager.create({
      name: 'Visit Reminder',
      language: 'id',
      body: 'Halo {{1}}, jadwal {{2}} — {{1}}',
      variables: { '1': 'Budi', '2': '10:00' },
      category: 'UTILITY',
    });
    const body = JSON.parse(String(calls[0].body));
    expect(body).toEqual({
      name: 'visit_reminder',
      language: 'id',
      category: 'UTILITY',
      components: [{ type: 'BODY', text: 'Halo {{1}}, jadwal {{2}} — {{1}}', example: { body_text: [['Budi', '10:00']] } }],
    });
    expect(result).toMatchObject({
      template: { id: '555', name: 'visit_reminder', variables: { '1': 'Budi', '2': '10:00' }, review: { status: 'pending' } },
      review: { outcome: 'submitted', review: { status: 'pending', providerStatus: 'PENDING', category: 'UTILITY' } },
    });
  });

  it('allowCategoryChange 를 켜면 allow_category_change: true', async () => {
    const { manager, calls } = setup([createRoute(() => json(200, { id: '1', status: 'PENDING', category: 'MARKETING' }))]);
    await manager.create({ name: 'p', language: 'en', body: 'Hi', category: 'UTILITY', allowCategoryChange: true });
    expect(JSON.parse(String(calls[0].body)).allow_category_change).toBe(true);
  });

  it('변수 없는 본문은 example 을 싣지 않는다 · 한글뿐인 이름은 시각 꼬리', async () => {
    const { manager, calls } = setup([createRoute(() => json(200, { id: '1', status: 'PENDING' }))]);
    await manager.create({ name: '재방문 감사', language: 'ko', body: '감사합니다', category: 'UTILITY' });
    const body = JSON.parse(String(calls[0].body));
    expect(body.components).toEqual([{ type: 'BODY', text: '감사합니다' }]);
    expect(body.name).toBe(`template_${(1765350000000).toString(36).slice(-8)}`);
  });

  it('category 가 없으면 부르기 전에 TemplateInputError', async () => {
    const { manager, calls } = setup([]);
    await expect(manager.create({ name: 'p', language: 'en', body: 'Hi' })).rejects.toBeInstanceOf(TemplateInputError);
    expect(calls).toHaveLength(0);
  });

  it('본문 변수의 예시가 빠지면 어느 변수인지 알려 주고 부르지 않는다', async () => {
    const { manager, calls } = setup([]);
    await expect(
      manager.create({ name: 'p', language: 'en', body: 'Hi {{1}} {{2}}', variables: { '1': 'Budi', '2': ' ' }, category: 'UTILITY' }),
    ).rejects.toThrow('{{2}}');
    expect(calls).toHaveLength(0);
  });

  it('Meta 거부 사유(error_user_title · msg)를 메시지에 싣는다', async () => {
    const { manager } = setup([
      createRoute(() =>
        json(400, {
          error: {
            code: 100,
            error_subcode: 2388024,
            message: 'Invalid parameter',
            error_user_title: 'Content in This Language Already Exists',
            error_user_msg: 'There is already English (US) content for this template.',
          },
        }),
      ),
    ]);
    await expect(manager.create({ name: 'p', language: 'en', body: 'Hi', category: 'UTILITY' })).rejects.toMatchObject({
      name: 'TemplateProviderError',
      code: 100,
      message: '[100] Content in This Language Already Exists: There is already English (US) content for this template.',
    });
  });

  it('응답에 id 가 없으면 성공으로 보지 않는다', async () => {
    const { manager } = setup([createRoute(() => json(200, { status: 'PENDING' }))]);
    await expect(manager.create({ name: 'p', language: 'en', body: 'Hi', category: 'UTILITY' })).rejects.toBeInstanceOf(TemplateProviderError);
  });
});

describe('WhatsAppCloudTemplateManager — 헤더 이미지 생성', () => {
  const imageRoute =
    (bytes: Uint8Array, headers: Record<string, string> = {}): Route =>
    (url) =>
      url.hostname === 'cdn.example.com' ? new Response(bytes, { status: 200, headers }) : undefined;
  const sessionRoute =
    (response: Response = json(200, { id: 'upload:MTphdHRhY2htZW50' })): Route =>
    (url, init) =>
      init.method === 'POST' && url.pathname === '/v21.0/777/uploads' ? response : undefined;
  const bytesRoute =
    (response: Response = json(200, { h: '4::aW1hZ2U=' })): Route =>
    (url, init) =>
      init.method === 'POST' && url.pathname === '/v21.0/upload:MTphdHRhY2htZW50' ? response : undefined;

  it('이미지를 받아 업로드 세션 → 바이트 업로드 → handle 을 헤더 예시로 싣는다', async () => {
    const { manager, calls } = setup(
      [
        imageRoute(JPEG, { 'content-length': String(JPEG.length) }),
        sessionRoute(),
        bytesRoute(),
        createRoute(() => json(200, { id: '42', status: 'PENDING', category: 'MARKETING' })),
      ],
      { appId: '777' },
    );
    const result = await manager.create({
      name: 'promo',
      language: 'en',
      body: 'Hi {{1}}',
      variables: { '1': 'Budi' },
      headerImageUrl: 'https://cdn.example.com/banners/New%20Year.jpeg',
      category: 'MARKETING',
    });

    expect(calls.map((call) => `${call.method} ${new URL(call.url).hostname}${new URL(call.url).pathname}`)).toEqual([
      'GET cdn.example.com/banners/New%20Year.jpeg',
      'POST graph.facebook.com/v21.0/777/uploads',
      'POST graph.facebook.com/v21.0/upload:MTphdHRhY2htZW50',
      'POST graph.facebook.com/v21.0/111/message_templates',
    ]);
    expect(calls[0].headers).not.toHaveProperty('authorization');
    const session = new URL(calls[1].url).searchParams;
    expect(Object.fromEntries(session)).toEqual({ file_name: 'New_Year.jpg', file_length: String(JPEG.length), file_type: 'image/jpeg' });
    expect(calls[1].headers.authorization).toBe('OAuth tok');
    expect(calls[2].headers).toMatchObject({ authorization: 'OAuth tok', file_offset: '0' });
    expect(calls[2].body).toEqual(JPEG);
    expect(JSON.parse(String(calls[3].body)).components).toEqual([
      { type: 'HEADER', format: 'IMAGE', example: { header_handle: ['4::aW1hZ2U='] } },
      { type: 'BODY', text: 'Hi {{1}}', example: { body_text: [['Budi']] } },
    ]);
    expect(result.template.headerImageUrl).toBe('https://cdn.example.com/banners/New%20Year.jpeg');
  });

  it('png 는 바이트로 알아본다', async () => {
    const { manager, calls } = setup(
      [imageRoute(PNG, { 'content-type': 'application/octet-stream' }), sessionRoute(), bytesRoute(), createRoute(() => json(200, { id: '1', status: 'PENDING' }))],
      { appId: '777' },
    );
    await manager.create({ name: 'p', language: 'en', body: 'Hi', headerImageUrl: 'https://cdn.example.com/x', category: 'UTILITY' });
    expect(new URL(calls[1].url).searchParams.get('file_type')).toBe('image/png');
    expect(new URL(calls[1].url).searchParams.get('file_name')).toBe('x.png');
  });

  it('appId 가 없으면 아무것도 부르지 않고 TemplateInputError', async () => {
    const { manager, calls } = setup([]);
    await expect(
      manager.create({ name: 'p', language: 'en', body: 'Hi', headerImageUrl: 'https://cdn.example.com/a.jpg', category: 'UTILITY' }),
    ).rejects.toThrow('appId');
    expect(calls).toHaveLength(0);
  });

  it.each([
    ['gif', new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]), {}, 'jpeg · png'],
    ['5MB 초과(헤더)', JPEG, { 'content-length': String(6 * 1024 * 1024) }, 'MB'],
    ['빈 파일', new Uint8Array([]), {}, '비어'],
  ])('이미지가 %s 이면 업로드 전에 TemplateInputError', async (_label, bytes, headers, message) => {
    const { manager, calls } = setup([imageRoute(bytes, headers)], { appId: '777' });
    await expect(
      manager.create({ name: 'p', language: 'en', body: 'Hi', headerImageUrl: 'https://cdn.example.com/a.jpg', category: 'UTILITY' }),
    ).rejects.toThrow(message);
    expect(calls).toHaveLength(1);
  });

  it('이미지 주소가 404 면 TemplateInputError', async () => {
    const { manager } = setup([(url) => (url.hostname === 'cdn.example.com' ? new Response('nf', { status: 404 }) : undefined)], { appId: '777' });
    await expect(
      manager.create({ name: 'p', language: 'en', body: 'Hi', headerImageUrl: 'https://cdn.example.com/a.jpg', category: 'UTILITY' }),
    ).rejects.toThrow('HTTP 404');
  });

  it('업로드 세션 실패는 TemplateProviderError, 업로드 단계 401 은 TemplateCredentialError — 템플릿은 만들지 않는다', async () => {
    const sessionFail = setup([imageRoute(JPEG), sessionRoute(json(400, { error: { code: 100, message: 'Invalid file_type' } }))], { appId: '777' });
    await expect(
      sessionFail.manager.create({ name: 'p', language: 'en', body: 'Hi', headerImageUrl: 'https://cdn.example.com/a.jpg', category: 'UTILITY' }),
    ).rejects.toMatchObject({ name: 'TemplateProviderError', message: '[100] Invalid file_type' });
    expect(sessionFail.calls.some((call) => call.url.includes('message_templates'))).toBe(false);

    const uploadAuth = setup(
      [imageRoute(JPEG), sessionRoute(), bytesRoute(json(401, { error: { code: 190, type: 'OAuthException', message: 'x' } }))],
      { appId: '777' },
    );
    await expect(
      uploadAuth.manager.create({ name: 'p', language: 'en', body: 'Hi', headerImageUrl: 'https://cdn.example.com/a.jpg', category: 'UTILITY' }),
    ).rejects.toBeInstanceOf(TemplateCredentialError);
  });

  it('세션 응답에 upload: id 가 없으면 바이트를 보내지 않는다', async () => {
    const { manager, calls } = setup([imageRoute(JPEG), sessionRoute(json(200, { id: '12345' }))], { appId: '777' });
    await expect(
      manager.create({ name: 'p', language: 'en', body: 'Hi', headerImageUrl: 'https://cdn.example.com/a.jpg', category: 'UTILITY' }),
    ).rejects.toBeInstanceOf(TemplateProviderError);
    expect(calls).toHaveLength(2);
  });
});
