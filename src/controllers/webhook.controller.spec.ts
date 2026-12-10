import { createHmac } from 'crypto';
import {
  ForbiddenException,
  InternalServerErrorException,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';
import { WebhookController } from './webhook.controller';
import type { WebhookService } from '../services/webhook.service';
import type { OmnichannelModuleOptions } from '../interfaces';

const flush = () => new Promise((resolve) => setImmediate(resolve));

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

    await expect(controller.handleMeta(payload)).resolves.toBe('EVENT_RECEIVED');

    expect(finished).toBe(true);
    expect(mockWebhookService.handleMetaWebhook).toHaveBeenCalledWith(payload);
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it('처리가 실패하면 500 을 던지고 ERROR 로그를 남긴다 — rejection 은 새지 않는다', async () => {
    mockWebhookService.handleMetaWebhook.mockRejectedValue(new Error('connection terminated'));

    await expect(controller.handleMeta({ object: 'instagram' })).rejects.toBeInstanceOf(
      InternalServerErrorException,
    );
    await flush();

    expect(errorSpy).toHaveBeenCalledWith(
      'Failed to process Meta webhook',
      expect.stringContaining('connection terminated'),
    );
    expect(unhandled).not.toHaveBeenCalled();
  });

  it('Error 가 아닌 값으로 실패해도 문자열로 남긴다', async () => {
    mockWebhookService.handleMetaWebhook.mockRejectedValue('boom');

    await expect(controller.handleMeta(null)).rejects.toBeInstanceOf(InternalServerErrorException);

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
      expect(
        controller.verifyWhatsAppCloud({
          'hub.mode': 'subscribe',
          'hub.verify_token': VERIFY_TOKEN,
          'hub.challenge': '1158201444',
        }),
      ).toBe('1158201444');
    });

    it('검증 토큰이 틀리면 403', () => {
      expect(() =>
        controller.verifyWhatsAppCloud({
          'hub.mode': 'subscribe',
          'hub.verify_token': 'wrong-token-xxxxx',
          'hub.challenge': '1158201444',
        }),
      ).toThrow(ForbiddenException);
    });

    it('hub.mode 가 subscribe 가 아니면 403', () => {
      expect(() =>
        controller.verifyWhatsAppCloud({
          'hub.mode': 'unsubscribe',
          'hub.verify_token': VERIFY_TOKEN,
          'hub.challenge': '1',
        }),
      ).toThrow(ForbiddenException);
    });

    it('검증 토큰이 설정되지 않았으면 어떤 요청에도 답하지 않는다', () => {
      const bare = new WebhookController({} as OmnichannelModuleOptions, mockWebhookService as never);
      expect(() =>
        bare.verifyWhatsAppCloud({ 'hub.mode': 'subscribe', 'hub.verify_token': '', 'hub.challenge': '1' }),
      ).toThrow(ForbiddenException);
    });
  });

  describe('POST /webhooks/whatsapp-cloud', () => {
    it('서명이 맞으면 처리하고 EVENT_RECEIVED', async () => {
      mockWebhookService.handleWhatsAppCloudWebhook.mockResolvedValue(undefined);

      await expect(
        controller.handleWhatsAppCloud(requestOf(payload, { 'x-hub-signature-256': sign(raw) }, raw), payload),
      ).resolves.toBe('EVENT_RECEIVED');
      expect(mockWebhookService.handleWhatsAppCloudWebhook).toHaveBeenCalledWith(payload);
    });

    it('대문자 hex 서명도 받는다', async () => {
      mockWebhookService.handleWhatsAppCloudWebhook.mockResolvedValue(undefined);
      const upper = `sha256=${sign(raw).slice('sha256='.length).toUpperCase()}`;

      await expect(
        controller.handleWhatsAppCloud(requestOf(payload, { 'x-hub-signature-256': upper }, raw), payload),
      ).resolves.toBe('EVENT_RECEIVED');
    });

    it('다른 시크릿으로 서명했으면 401 이고 처리하지 않는다', async () => {
      await expect(
        controller.handleWhatsAppCloud(
          requestOf(payload, { 'x-hub-signature-256': sign(raw, 'someone-else') }, raw),
          payload,
        ),
      ).rejects.toBeInstanceOf(UnauthorizedException);
      expect(mockWebhookService.handleWhatsAppCloudWebhook).not.toHaveBeenCalled();
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('서명 불일치'));
    });

    it('본문이 바뀌었으면(서명은 원문 것) 401', async () => {
      const tampered = Buffer.from(JSON.stringify({ ...payload, injected: true }));
      await expect(
        controller.handleWhatsAppCloud(requestOf(payload, { 'x-hub-signature-256': sign(raw) }, tampered), payload),
      ).rejects.toBeInstanceOf(UnauthorizedException);
    });

    it('서명 헤더가 없으면 401', async () => {
      await expect(
        controller.handleWhatsAppCloud(requestOf(payload, {}, raw), payload),
      ).rejects.toBeInstanceOf(UnauthorizedException);
      expect(mockWebhookService.handleWhatsAppCloudWebhook).not.toHaveBeenCalled();
    });

    it('서명 형식이 틀리면(sha1 등) 401', async () => {
      await expect(
        controller.handleWhatsAppCloud(requestOf(payload, { 'x-hub-signature-256': 'sha1=abcdef' }, raw), payload),
      ).rejects.toBeInstanceOf(UnauthorizedException);
    });

    it('rawBody 가 없으면(호스트 rawBody: true 누락) 500 과 ERROR — 서명 없이 통과시키지 않는다', async () => {
      await expect(
        controller.handleWhatsAppCloud(requestOf(payload, { 'x-hub-signature-256': sign(raw) }, undefined), payload),
      ).rejects.toBeInstanceOf(InternalServerErrorException);
      expect(mockWebhookService.handleWhatsAppCloudWebhook).not.toHaveBeenCalled();
      expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('rawBody'));
    });

    it('rawBody 가 Buffer 가 아니면(문자열 등) 500', async () => {
      await expect(
        controller.handleWhatsAppCloud(
          requestOf(payload, { 'x-hub-signature-256': sign(raw) }, raw.toString('utf8')),
          payload,
        ),
      ).rejects.toBeInstanceOf(InternalServerErrorException);
    });

    it('앱 시크릿이 없으면 500 과 ERROR — 서명 없이 통과시키지 않는다', async () => {
      const bare = new WebhookController({} as OmnichannelModuleOptions, mockWebhookService as never);
      await expect(
        bare.handleWhatsAppCloud(requestOf(payload, { 'x-hub-signature-256': sign(raw) }, raw), payload),
      ).rejects.toBeInstanceOf(InternalServerErrorException);
      expect(mockWebhookService.handleWhatsAppCloudWebhook).not.toHaveBeenCalled();
      expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('appSecret'));
    });

    it('처리가 실패하면 500 — Meta 가 다시 보낸다', async () => {
      mockWebhookService.handleWhatsAppCloudWebhook.mockRejectedValue(new Error('db down'));

      await expect(
        controller.handleWhatsAppCloud(requestOf(payload, { 'x-hub-signature-256': sign(raw) }, raw), payload),
      ).rejects.toBeInstanceOf(InternalServerErrorException);
      expect(errorSpy).toHaveBeenCalledWith(
        'Failed to process WhatsApp Cloud webhook',
        expect.stringContaining('db down'),
      );
    });
  });
});
