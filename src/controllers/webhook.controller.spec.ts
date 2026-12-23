import { createHmac } from 'crypto';
import { Logger, UnauthorizedException } from '@nestjs/common';
import type { Request, Response } from 'express';
import { getExpectedTwilioSignature } from 'twilio';
import { WebhookController } from './webhook.controller';
import type { WebhookService } from '../services/webhook.service';
import type { OmnichannelModuleOptions } from '../interfaces';

const flush = () => new Promise((resolve) => setImmediate(resolve));

/** 상태 코드만 기록하는 응답 대역. 실패는 예외가 아니라 상태 코드로 돌려준다(호스트 예외 필터가 body 를 알림에 싣지 않게). */
const fakeRes = () => {
  const res = { statusCode: 200, status: jest.fn() };
  res.status.mockImplementation((code: number) => {
    res.statusCode = code;
    return res;
  });
  return res as typeof res & Response;
};

/**
 * `handleMeta` 는 저장을 마친 뒤 200 을 주고, 실패는 500 으로 돌려 Meta 가 다시 보내게 한다(AXRND-188).
 * 실패를 잡지 않으면 unhandled rejection 으로 서버 프로세스가 종료된다(DEV-236: 12-09 myderma prod 약 2분 503).
 */
describe('WebhookController.handleMeta', () => {
  const mockWebhookService = { handleMetaWebhook: jest.fn() };
  let controller: WebhookController;
  let errorSpy: jest.SpyInstance;
  let unhandled: jest.Mock;

  beforeEach(() => {
    jest.clearAllMocks();
    controller = new WebhookController(undefined, mockWebhookService as unknown as WebhookService);
    errorSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    unhandled = jest.fn();
    process.on('unhandledRejection', unhandled);
  });

  afterEach(() => {
    process.off('unhandledRejection', unhandled);
    jest.restoreAllMocks();
  });

  it('처리가 끝난 뒤 EVENT_RECEIVED 를 돌려준다', async () => {
    let finished = false;
    mockWebhookService.handleMetaWebhook.mockImplementation(async () => {
      await flush();
      finished = true;
    });
    const payload = { object: 'instagram', entry: [] };

    const res = fakeRes();
    await expect(controller.handleMeta(payload, res)).resolves.toBe('EVENT_RECEIVED');

    expect(finished).toBe(true);
    expect(res.status).not.toHaveBeenCalled();
    expect(mockWebhookService.handleMetaWebhook).toHaveBeenCalledWith(payload);
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it('처리가 실패하면 500 을 돌려주고(던지지 않는다) ERROR 로그를 남긴다 — rejection 은 새지 않는다', async () => {
    mockWebhookService.handleMetaWebhook.mockRejectedValue(new Error('connection terminated'));

    const res = fakeRes();
    await expect(controller.handleMeta({ object: 'instagram' }, res)).resolves.toBe('Processing failed');
    expect(res.statusCode).toBe(500);
    await flush();

    expect(errorSpy).toHaveBeenCalledWith(
      'Failed to process Meta webhook',
      expect.stringContaining('connection terminated'),
    );
    expect(unhandled).not.toHaveBeenCalled();
  });

  it('Error 가 아닌 값으로 실패해도 문자열로 남긴다', async () => {
    mockWebhookService.handleMetaWebhook.mockRejectedValue('boom');

    const res = fakeRes();
    await expect(controller.handleMeta(null, res)).resolves.toBe('Processing failed');
    expect(res.statusCode).toBe(500);

    expect(errorSpy).toHaveBeenCalledWith('Failed to process Meta webhook', 'boom');
  });
});

describe('WebhookController — WhatsApp Cloud API', () => {
  const APP_SECRET = 'test-app-secret';
  const VERIFY_TOKEN = 'test-verify-token';
  const options = {
    whatsappCloud: { appSecret: APP_SECRET, webhookVerifyToken: VERIFY_TOKEN },
  } as OmnichannelModuleOptions;

  const mockWebhookService = { handleWhatsAppCloudWebhook: jest.fn() };
  let controller: WebhookController;
  let errorSpy: jest.SpyInstance;
  let warnSpy: jest.SpyInstance;

  const sign = (body: Buffer, secret = APP_SECRET) =>
    `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;

  const requestOf = (body: unknown, headers: Record<string, string | undefined>, rawBody?: unknown) =>
    ({ headers, rawBody, body } as unknown as Request);

  const payload = { object: 'whatsapp_business_account', entry: [] };
  const raw = Buffer.from(JSON.stringify(payload));

  beforeEach(() => {
    jest.clearAllMocks();
    controller = new WebhookController(options, mockWebhookService as unknown as WebhookService);
    errorSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
  });

  afterEach(() => jest.restoreAllMocks());

  describe('GET /webhooks/whatsapp-cloud', () => {
    it('검증 토큰이 맞으면 challenge 를 그대로 돌려준다', () => {
      const res = fakeRes();
      expect(
        controller.verifyWhatsAppCloud(
          { 'hub.mode': 'subscribe', 'hub.verify_token': VERIFY_TOKEN, 'hub.challenge': '1158201444' },
          res,
        ),
      ).toBe('1158201444');
      expect(res.status).not.toHaveBeenCalled();
    });

    it('검증 토큰이 틀리면 403', () => {
      const res = fakeRes();
      expect(
        controller.verifyWhatsAppCloud(
          { 'hub.mode': 'subscribe', 'hub.verify_token': 'wrong-token-xxxxx', 'hub.challenge': '1158201444' },
          res,
        ),
      ).not.toBe('1158201444');
      expect(res.statusCode).toBe(403);
    });

    it('hub.mode 가 subscribe 가 아니면 403', () => {
      const res = fakeRes();
      expect(
        controller.verifyWhatsAppCloud(
          { 'hub.mode': 'unsubscribe', 'hub.verify_token': VERIFY_TOKEN, 'hub.challenge': '1' },
          res,
        ),
      ).not.toBe('1');
      expect(res.statusCode).toBe(403);
    });

    it('검증 토큰이 설정되지 않았으면 어떤 요청에도 답하지 않는다', () => {
      const bare = new WebhookController({} as OmnichannelModuleOptions, mockWebhookService as never);
      const res = fakeRes();
      expect(
        bare.verifyWhatsAppCloud({ 'hub.mode': 'subscribe', 'hub.verify_token': '', 'hub.challenge': '1' }, res),
      ).not.toBe('1');
      expect(res.statusCode).toBe(403);
    });
  });

  describe('POST /webhooks/whatsapp-cloud', () => {
    it('서명이 맞으면 처리하고 EVENT_RECEIVED', async () => {
      const res = fakeRes();
      mockWebhookService.handleWhatsAppCloudWebhook.mockResolvedValue(undefined);

      await expect(
        controller.handleWhatsAppCloud(requestOf(payload, { 'x-hub-signature-256': sign(raw) }, raw), payload, res),
      ).resolves.toBe('EVENT_RECEIVED');
      expect(res.status).not.toHaveBeenCalled();
      expect(mockWebhookService.handleWhatsAppCloudWebhook).toHaveBeenCalledWith(payload);
    });

    it('대문자 hex 서명도 받는다', async () => {
      const res = fakeRes();
      mockWebhookService.handleWhatsAppCloudWebhook.mockResolvedValue(undefined);
      const upper = `sha256=${sign(raw).slice('sha256='.length).toUpperCase()}`;

      await expect(
        controller.handleWhatsAppCloud(requestOf(payload, { 'x-hub-signature-256': upper }, raw), payload, res),
      ).resolves.toBe('EVENT_RECEIVED');
    });

    it('다른 시크릿으로 서명했으면 401 이고 처리하지 않는다', async () => {
      const res = fakeRes();
      await expect(
        controller.handleWhatsAppCloud(
          requestOf(payload, { 'x-hub-signature-256': sign(raw, 'someone-else') }, raw),
          payload,
          res,
        ),
      ).resolves.toBe('Invalid signature');
      expect(res.statusCode).toBe(401);
      expect(mockWebhookService.handleWhatsAppCloudWebhook).not.toHaveBeenCalled();
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('서명 불일치'));
    });

    it('본문이 바뀌었으면(서명은 원문 것) 401', async () => {
      const res = fakeRes();
      const tampered = Buffer.from(JSON.stringify({ ...payload, injected: true }));
      await expect(
        controller.handleWhatsAppCloud(requestOf(payload, { 'x-hub-signature-256': sign(raw) }, tampered), payload, res),
      ).resolves.toBe('Invalid signature');
      expect(res.statusCode).toBe(401);
    });

    it('서명 헤더가 없으면 401', async () => {
      const res = fakeRes();
      await expect(
        controller.handleWhatsAppCloud(requestOf(payload, {}, raw), payload, res),
      ).resolves.toBe('Invalid signature');
      expect(res.statusCode).toBe(401);
      expect(mockWebhookService.handleWhatsAppCloudWebhook).not.toHaveBeenCalled();
    });

    it('서명 형식이 틀리면(sha1 등) 401', async () => {
      const res = fakeRes();
      await expect(
        controller.handleWhatsAppCloud(requestOf(payload, { 'x-hub-signature-256': 'sha1=abcdef' }, raw), payload, res),
      ).resolves.toBe('Invalid signature');
      expect(res.statusCode).toBe(401);
    });

    it('rawBody 가 없으면(호스트 rawBody: true 누락) 500 과 ERROR — 서명 없이 통과시키지 않는다', async () => {
      const res = fakeRes();
      await expect(
        controller.handleWhatsAppCloud(requestOf(payload, { 'x-hub-signature-256': sign(raw) }, undefined), payload, res),
      ).resolves.toMatch(/failed|not configured/);
      expect(res.statusCode).toBe(500);
      expect(mockWebhookService.handleWhatsAppCloudWebhook).not.toHaveBeenCalled();
      expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('rawBody'));
    });

    it('rawBody 가 Buffer 가 아니면(문자열 등) 500', async () => {
      const res = fakeRes();
      await expect(
        controller.handleWhatsAppCloud(
          requestOf(payload, { 'x-hub-signature-256': sign(raw) }, raw.toString('utf8')),
          payload,
          res,
        ),
      ).resolves.toMatch(/failed|not configured/);
      expect(res.statusCode).toBe(500);
    });

    it('앱 시크릿이 없으면 500 과 ERROR — 서명 없이 통과시키지 않는다', async () => {
      const res = fakeRes();
      const bare = new WebhookController({} as OmnichannelModuleOptions, mockWebhookService as never);
      await expect(
        bare.handleWhatsAppCloud(requestOf(payload, { 'x-hub-signature-256': sign(raw) }, raw), payload, res),
      ).resolves.toMatch(/failed|not configured/);
      expect(res.statusCode).toBe(500);
      expect(mockWebhookService.handleWhatsAppCloudWebhook).not.toHaveBeenCalled();
      expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('appSecret'));
    });

    it('처리가 실패하면 500 — Meta 가 다시 보낸다', async () => {
      const res = fakeRes();
      mockWebhookService.handleWhatsAppCloudWebhook.mockRejectedValue(new Error('db down'));

      await expect(
        controller.handleWhatsAppCloud(requestOf(payload, { 'x-hub-signature-256': sign(raw) }, raw), payload, res),
      ).resolves.toMatch(/failed|not configured/);
      expect(res.statusCode).toBe(500);
      expect(errorSpy).toHaveBeenCalledWith(
        'Failed to process WhatsApp Cloud webhook',
        expect.stringContaining('db down'),
      );
    });

    it('실패 로그(stack)에 실린 고객 번호는 가린다 — 호스트 훅 오류가 여기까지 올라온다(AXRND-501)', async () => {
      const res = fakeRes();
      mockWebhookService.handleWhatsAppCloudWebhook.mockRejectedValue(
        new Error('opt-out write failed for whatsapp:+12025550142'),
      );

      await controller.handleWhatsAppCloud(requestOf(payload, { 'x-hub-signature-256': sign(raw) }, raw), payload, res);

      const logged = errorSpy.mock.calls.map((c) => c.map(String).join(' ')).join('\n');
      expect(logged).toContain('opt-out write failed for whatsapp:+*******0142');
      expect(logged).not.toContain('12025550142');
    });
  });
});

/**
 * Twilio 수신 · 상태 콜백의 서명 검증 (MW-387).
 * 서명이나 토큰이 없으면 환경과 무관하게 401 이다 — 1.21.1 까지는 NODE_ENV=production 에서만 거부해
 * staging 이 서명 없는 요청으로 대화 · 메시지를 만들었다.
 */
describe('WebhookController — Twilio 서명 검증', () => {
  const APP_URL = 'https://api.example.test';
  const GLOBAL_TOKEN = 'global-auth-token';
  const CLINIC_TOKEN = 'clinic-auth-token';
  const CLINIC_NUMBER = 'whatsapp:+15550000001';
  const CUSTOMER = 'whatsapp:+15550000002';

  const mockWebhookService = { handleTwilioWebhook: jest.fn() };
  const resolver = jest.fn();
  let errorSpy: jest.SpyInstance;
  const savedEnv = process.env['NODE_ENV'];

  const inboundBody = { From: CUSTOMER, To: CLINIC_NUMBER, Body: '안녕하세요 👋', MessageSid: 'SM0001' };
  const statusBody = { From: CLINIC_NUMBER, To: CUSTOMER, MessageStatus: 'delivered', MessageSid: 'SM0002' };

  const sign = (token: string, path: string, body: Record<string, string>) =>
    getExpectedTwilioSignature(token, `${APP_URL}${path}`, body);

  const requestOf = (body: unknown, signature?: string) =>
    ({ headers: signature === undefined ? {} : { 'x-twilio-signature': signature }, body } as unknown as Request);

  const controllerOf = (overrides: Partial<OmnichannelModuleOptions> = {}) =>
    new WebhookController(
      {
        appUrl: APP_URL,
        twilio: { accountSid: 'ACtest', authToken: GLOBAL_TOKEN },
        webhookChannelResolver: resolver,
        ...overrides,
      } as unknown as OmnichannelModuleOptions,
      mockWebhookService as unknown as WebhookService,
    );

  beforeEach(() => {
    jest.clearAllMocks();
    resolver.mockResolvedValue(null);
    mockWebhookService.handleTwilioWebhook.mockResolvedValue(undefined);
    errorSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    process.env['NODE_ENV'] = 'staging';
  });

  afterEach(() => {
    jest.restoreAllMocks();
    if (savedEnv === undefined) delete process.env['NODE_ENV'];
    else process.env['NODE_ENV'] = savedEnv;
  });

  describe('올바른 서명', () => {
    it('공용 토큰으로 서명한 수신을 처리한다', async () => {
      const req = requestOf(inboundBody, sign(GLOBAL_TOKEN, '/webhooks/twilio', inboundBody));

      await expect(controllerOf().handleTwilio(req, inboundBody as never)).resolves.toEqual({ success: true });
      expect(mockWebhookService.handleTwilioWebhook).toHaveBeenCalledWith(inboundBody, null);
    });

    it('수신은 To(병원 번호)로 찾은 병원 토큰으로 검증하고 그 설정을 넘긴다', async () => {
      const clinic = { clinicId: 7, twilio: { accountSid: 'ACclinic', authToken: CLINIC_TOKEN } };
      resolver.mockImplementation(async (_channel: string, id: string) => (id === CLINIC_NUMBER ? clinic : null));
      const req = requestOf(inboundBody, sign(CLINIC_TOKEN, '/webhooks/twilio', inboundBody));

      await expect(controllerOf().handleTwilio(req, inboundBody as never)).resolves.toEqual({ success: true });
      expect(resolver.mock.calls[0]).toEqual(['whatsapp', CLINIC_NUMBER]);
      expect(mockWebhookService.handleTwilioWebhook).toHaveBeenCalledWith(inboundBody, clinic);
    });

    it('상태 콜백은 From(병원 번호)으로 찾은 병원 토큰으로 검증한다', async () => {
      const clinic = { clinicId: 7, twilio: { accountSid: 'ACclinic', authToken: CLINIC_TOKEN } };
      resolver.mockImplementation(async (_channel: string, id: string) => (id === CLINIC_NUMBER ? clinic : null));
      const req = requestOf(statusBody, sign(CLINIC_TOKEN, '/webhooks/twilio/status', statusBody));

      await expect(controllerOf().handleTwilioStatus(req, statusBody)).resolves.toEqual({ success: true });
      expect(resolver.mock.calls[0]).toEqual(['whatsapp', CLINIC_NUMBER]);
      expect(mockWebhookService.handleTwilioWebhook).toHaveBeenCalledWith(statusBody, clinic);
    });

    it('병원 조회가 실패하면 공용 토큰으로 검증한다', async () => {
      resolver.mockRejectedValue(new Error('db down'));
      const req = requestOf(inboundBody, sign(GLOBAL_TOKEN, '/webhooks/twilio', inboundBody));

      await expect(controllerOf().handleTwilio(req, inboundBody as never)).resolves.toEqual({ success: true });
    });
  });

  describe('거부 — 대화 · 메시지를 만들지 않는다', () => {
    const expectRejected = async (run: Promise<unknown>) => {
      await expect(run).rejects.toBeInstanceOf(UnauthorizedException);
      expect(mockWebhookService.handleTwilioWebhook).not.toHaveBeenCalled();
    };

    it.each(['staging', 'development', 'test', undefined])(
      '서명 헤더가 없으면 NODE_ENV=%s 에서도 401',
      async (env) => {
        if (env === undefined) delete process.env['NODE_ENV'];
        else process.env['NODE_ENV'] = env;

        await expectRejected(controllerOf().handleTwilio(requestOf(inboundBody), inboundBody as never));
        await expectRejected(controllerOf().handleTwilioStatus(requestOf(statusBody), statusBody));
        expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('Missing Twilio signature'));
      },
    );

    it('서명 헤더가 빈 문자열이어도 401', async () => {
      await expectRejected(controllerOf().handleTwilio(requestOf(inboundBody, ''), inboundBody as never));
    });

    it('다른 토큰으로 서명했으면 401', async () => {
      const req = requestOf(inboundBody, sign('attacker-token', '/webhooks/twilio', inboundBody));
      await expectRejected(controllerOf().handleTwilio(req, inboundBody as never));
    });

    it('본문이 바뀌었으면(서명은 원문 것) 401', async () => {
      const signature = sign(GLOBAL_TOKEN, '/webhooks/twilio', inboundBody);
      const tampered = { ...inboundBody, From: 'whatsapp:+15550000009' };
      await expectRejected(controllerOf().handleTwilio(requestOf(tampered, signature), tampered as never));
    });

    it('수신 경로의 서명을 상태 경로에 쓰면 401', async () => {
      const req = requestOf(inboundBody, sign(GLOBAL_TOKEN, '/webhooks/twilio', inboundBody));
      await expectRejected(controllerOf().handleTwilioStatus(req, inboundBody));
    });

    it('서명은 있는데 검증할 토큰이 없으면 401 — 검증 없이 통과시키지 않는다', async () => {
      const req = requestOf(inboundBody, sign(GLOBAL_TOKEN, '/webhooks/twilio', inboundBody));
      await expectRejected(controllerOf({ twilio: undefined }).handleTwilio(req, inboundBody as never));
      expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('Missing Twilio auth token'));
    });

    it('옵션이 주입되지 않아도(undefined) 401', async () => {
      const bare = new WebhookController(undefined, mockWebhookService as unknown as WebhookService);
      await expectRejected(bare.handleTwilio(requestOf(inboundBody), inboundBody as never));
    });
  });

  describe('allowUnsignedTwilioWebhooks (로컬 개발)', () => {
    it('켜면 운영이 아닌 환경에서 서명 없는 요청을 받는다', async () => {
      process.env['NODE_ENV'] = 'development';
      const controller = controllerOf({ allowUnsignedTwilioWebhooks: true });

      await expect(controller.handleTwilio(requestOf(inboundBody), inboundBody as never)).resolves.toEqual({
        success: true,
      });
      expect(mockWebhookService.handleTwilioWebhook).toHaveBeenCalledTimes(1);
    });

    it('켜도 NODE_ENV=production 이면 401', async () => {
      process.env['NODE_ENV'] = 'production';
      const controller = controllerOf({ allowUnsignedTwilioWebhooks: true });

      await expect(controller.handleTwilio(requestOf(inboundBody), inboundBody as never)).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
      expect(mockWebhookService.handleTwilioWebhook).not.toHaveBeenCalled();
    });

    it('켜도 틀린 서명은 401', async () => {
      process.env['NODE_ENV'] = 'development';
      const req = requestOf(inboundBody, sign('attacker-token', '/webhooks/twilio', inboundBody));

      await expect(
        controllerOf({ allowUnsignedTwilioWebhooks: true }).handleTwilio(req, inboundBody as never),
      ).rejects.toBeInstanceOf(UnauthorizedException);
      expect(mockWebhookService.handleTwilioWebhook).not.toHaveBeenCalled();
    });

    it("true 가 아닌 값('true' 문자열 등)은 켠 것으로 보지 않는다", async () => {
      process.env['NODE_ENV'] = 'development';
      const controller = controllerOf({ allowUnsignedTwilioWebhooks: 'true' as unknown as boolean });

      await expect(controller.handleTwilio(requestOf(inboundBody), inboundBody as never)).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
    });
  });
});
