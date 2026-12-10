import { createTemplateManager } from './index';
import type { TwilioClient } from './twilio-template-manager';
import {
  TemplateCredentialError,
  TemplateInputError,
  TemplateProviderError,
  type TemplateManager,
} from './types';

/**
 * 공급사 공통 계약. 같은 시나리오를 Twilio(SDK 대역)와 Cloud(fetch 대역) 둘 다에 돌린다 — 호스트가 공급사를 몰라도
 * 같은 결과를 받는지 본다. 대역은 상태를 가진다(만든 것은 목록에 보이고, 지운 것은 사라진다).
 */

type Failure = 'auth' | 'server' | null;

interface Seed {
  name: string;
  language: string;
  body: string;
  approved: boolean;
}

interface Harness {
  manager: TemplateManager;
  seed(seed: Seed): string;
  fail(kind: Failure): void;
  calls(): number;
}

function twilioHarness(): Harness {
  const items = new Map<string, Record<string, unknown> & { approval?: Record<string, unknown> }>();
  let failure: Failure = null;
  let calls = 0;
  let seq = 0;
  const guard = () => {
    calls++;
    if (failure === 'auth') throw Object.assign(new Error('Authenticate'), { status: 401, code: 20003 });
    if (failure === 'server') throw Object.assign(new Error('Service Unavailable'), { status: 503 });
  };
  const notFound = () => Object.assign(new Error('The requested resource was not found'), { status: 404, code: 20404 });
  const nextSid = () => `HX${String(++seq).padStart(32, '0')}`;

  const contents = Object.assign(
    (sid: string) => ({
      fetch: async () => {
        guard();
        const item = items.get(sid);
        if (!item) throw notFound();
        return { sid, ...item };
      },
      remove: async () => {
        guard();
        if (!items.delete(sid)) throw notFound();
        return true;
      },
      approvalCreate: {
        create: async (params: { name: string; category: string }) => {
          guard();
          const item = items.get(sid);
          if (!item) throw notFound();
          item.approval = { status: 'received', category: params.category, name: params.name };
          return { status: 'received' };
        },
      },
      approvalFetch: () => ({
        fetch: async () => {
          guard();
          const item = items.get(sid);
          if (!item?.approval) throw notFound();
          return { whatsapp: item.approval };
        },
      }),
    }),
    {
      create: async (params: Record<string, unknown>) => {
        guard();
        const sid = nextSid();
        items.set(sid, {
          friendlyName: params.friendly_name,
          language: params.language,
          types: params.types,
          variables: params.variables ?? {},
        });
        return { sid, ...items.get(sid) };
      },
    },
  );
  const rows = () =>
    [...items.entries()].map(([sid, item]) => ({
      sid,
      ...item,
      approvalRequests: item.approval ? { whatsapp: item.approval } : undefined,
    }));
  const client = {
    content: {
      v1: { contents },
      v2: {
        contents: {
          list: async () => {
            guard();
            return rows().filter((row) => row.approval?.status === 'approved');
          },
        },
        contentAndApprovals: {
          list: async () => {
            guard();
            return rows();
          },
        },
      },
    },
  } as unknown as TwilioClient;

  return {
    manager: createTemplateManager(
      { provider: 'twilio', accountSid: 'AC00000000000000000000000000000000', authToken: 'token' },
      { twilioClient: client },
    ),
    seed: (seed) => {
      const sid = nextSid();
      items.set(sid, {
        friendlyName: seed.name,
        language: seed.language,
        types: { 'twilio/text': { body: seed.body } },
        variables: {},
        ...(seed.approved ? { approval: { status: 'approved', category: 'UTILITY' } } : {}),
      });
      return sid;
    },
    fail: (kind) => {
      failure = kind;
    },
    calls: () => calls,
  };
}

function cloudHarness(): Harness {
  const items = new Map<string, Record<string, unknown>>();
  let failure: Failure = null;
  let calls = 0;
  let seq = 900;
  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    calls++;
    if (failure === 'auth') {
      return json(401, { error: { code: 190, type: 'OAuthException', message: 'Invalid OAuth access token' } });
    }
    if (failure === 'server') return json(500, { error: { code: 2, message: 'Service temporarily unavailable' } });
    const url = new URL(String(input));
    const method = init?.method ?? 'GET';
    if (url.pathname === '/v21.0/111/message_templates') {
      if (method === 'GET') return json(200, { data: [...items.values()] });
      if (method === 'POST') {
        const body = JSON.parse(String(init?.body));
        const id = String(++seq);
        items.set(id, { id, name: body.name, language: body.language, status: 'PENDING', category: body.category, components: body.components, rejected_reason: 'NONE' });
        return json(200, { id, status: 'PENDING', category: body.category });
      }
      if (method === 'DELETE') {
        const id = url.searchParams.get('hsm_id') ?? '';
        const item = items.get(id);
        if (!item || item.name !== url.searchParams.get('name')) {
          return json(400, { error: { code: 100, message: 'Invalid parameter' } });
        }
        items.delete(id);
        return json(200, { success: true });
      }
    }
    return json(400, { error: { code: 100, error_subcode: 33, message: 'Unsupported get request' } });
  }) as typeof fetch;

  return {
    manager: createTemplateManager(
      { provider: 'whatsapp_cloud', accessToken: 'token', messagingAccountId: '111' },
      { fetchImpl },
    ),
    seed: (seed) => {
      const id = String(++seq);
      items.set(id, {
        id,
        name: seed.name,
        language: seed.language,
        status: seed.approved ? 'APPROVED' : 'PENDING',
        category: 'UTILITY',
        components: [{ type: 'BODY', text: seed.body }],
        rejected_reason: 'NONE',
      });
      return id;
    },
    fail: (kind) => {
      failure = kind;
    },
    calls: () => calls,
  };
}

describe.each([
  ['twilio', twilioHarness],
  ['whatsapp_cloud', cloudHarness],
] as const)('템플릿 관리 포트 계약 — %s', (provider, makeHarness) => {
  let h: Harness;
  beforeEach(() => {
    h = makeHarness();
  });

  describe('happy path', () => {
    it('목록은 id · 이름 · 언어 · 본문 · 심사 상태를 준다', async () => {
      const id = h.seed({ name: 'visit_reminder', language: 'en', body: 'Hi {{1}}', approved: true });
      const list = await h.manager.list();
      expect(list).toHaveLength(1);
      expect(list[0]).toMatchObject({
        provider,
        id,
        name: 'visit_reminder',
        language: 'en',
        body: 'Hi {{1}}',
        review: { status: 'approved' },
      });
    });

    it('approvedOnly 는 승인된 것만 준다', async () => {
      h.seed({ name: 'approved_one', language: 'en', body: 'a', approved: true });
      h.seed({ name: 'pending_one', language: 'en', body: 'b', approved: false });
      const list = await h.manager.list({ approvedOnly: true });
      expect(list.map((t) => t.name)).toEqual(['approved_one']);
    });

    it('category 를 주고 만들면 심사까지 들어가고, 단건 조회로 보인다', async () => {
      const result = await h.manager.create({
        name: 'welcome_note',
        language: 'en',
        body: 'Hello {{1}}',
        variables: { '1': 'Budi' },
        category: 'UTILITY',
      });
      expect(result.review.outcome).toBe('submitted');
      expect(result.template.id).not.toBe('');
      const found = await h.manager.get(result.template.id);
      expect(found?.id).toBe(result.template.id);
      expect(['submitted', 'pending']).toContain(found?.review.status);
      expect(['submitted', 'pending']).toContain((await h.manager.getReview(result.template.id)).status);
    });

    it('지우면 목록에서 사라지고, 다시 지우면 absent', async () => {
      const id = h.seed({ name: 'old_promo', language: 'en', body: 'x', approved: true });
      await expect(h.manager.delete(id)).resolves.toBe('deleted');
      await expect(h.manager.get(id)).resolves.toBeNull();
      await expect(h.manager.delete(id)).resolves.toBe('absent');
    });
  });

  describe('failure', () => {
    it('목록 조회 실패는 빈 배열이 아니라 TemplateProviderError', async () => {
      h.seed({ name: 'a', language: 'en', body: 'a', approved: true });
      h.fail('server');
      await expect(h.manager.list()).rejects.toBeInstanceOf(TemplateProviderError);
    });

    it.each(['list', 'get', 'create', 'delete', 'getReview'] as const)(
      '자격증명 거부는 %s 에서 TemplateCredentialError',
      async (method) => {
        const id = h.seed({ name: 'a', language: 'en', body: 'a', approved: true });
        h.fail('auth');
        const run = {
          list: () => h.manager.list(),
          get: () => h.manager.get(id),
          create: () => h.manager.create({ name: 'n', language: 'en', body: 'b', category: 'UTILITY' }),
          delete: () => h.manager.delete(id),
          getReview: () => h.manager.getReview(id),
        }[method];
        await expect(run()).rejects.toBeInstanceOf(TemplateCredentialError);
      },
    );

    it('빈 본문은 공급사를 부르기 전에 TemplateInputError', async () => {
      await expect(
        h.manager.create({ name: 'n', language: 'en', body: '  ', category: 'UTILITY' }),
      ).rejects.toBeInstanceOf(TemplateInputError);
      expect(h.calls()).toBe(0);
    });

    it('https 가 아닌 헤더 이미지는 TemplateInputError', async () => {
      await expect(
        h.manager.create({
          name: 'n',
          language: 'en',
          body: 'b',
          category: 'UTILITY',
          headerImageUrl: 'http://cdn.example.com/a.png',
        }),
      ).rejects.toBeInstanceOf(TemplateInputError);
      expect(h.calls()).toBe(0);
    });
  });

  describe('edge case', () => {
    it('빈 계정은 빈 배열(실패와 구분된다)', async () => {
      await expect(h.manager.list()).resolves.toEqual([]);
    });

    it('없는 id 의 단건 조회는 null', async () => {
      await expect(h.manager.get('HX99999999999999999999999999999999')).resolves.toBeNull();
    });

    it('limit 만큼만 준다', async () => {
      h.seed({ name: 'a', language: 'en', body: 'a', approved: true });
      h.seed({ name: 'b', language: 'en', body: 'b', approved: true });
      h.seed({ name: 'c', language: 'en', body: 'c', approved: true });
      // Twilio 는 SDK 가 limit 을 지킨다 — 대역은 limit 을 모르니 Cloud 만 개수를 본다.
      const list = await h.manager.list({ limit: 2 });
      if (provider === 'whatsapp_cloud') expect(list).toHaveLength(2);
      else expect(list.length).toBeGreaterThan(0);
    });
  });
});
