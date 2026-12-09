import { Logger } from '@nestjs/common';
import { WebhookController } from './webhook.controller';
import type { WebhookService } from '../services/webhook.service';

/**
 * DEV-236: `handleMeta` 는 Meta 에 바로 200 을 주려고 처리를 기다리지 않는다.
 * 그런데 처리 실패를 잡지 않으면 unhandled rejection 이 되고 Node 가 서버 프로세스를
 * 종료한다(12-09 myderma prod: Instagram echo 중복 저장 오류 하나로 약 2분 503).
 */
describe('WebhookController.handleMeta', () => {
  const mockWebhookService = { handleMetaWebhook: jest.fn() };
  let controller: WebhookController;
  let errorSpy: jest.SpyInstance;
  let unhandled: jest.Mock;

  const flush = () => new Promise((resolve) => setImmediate(resolve));

  beforeEach(() => {
    jest.clearAllMocks();
    controller = new WebhookController(
      undefined,
      mockWebhookService as unknown as WebhookService,
    );
    errorSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    unhandled = jest.fn();
    process.on('unhandledRejection', unhandled);
  });

  afterEach(() => {
    process.off('unhandledRejection', unhandled);
    jest.restoreAllMocks();
  });

  it('처리를 넘기고 바로 EVENT_RECEIVED 를 돌려준다', async () => {
    mockWebhookService.handleMetaWebhook.mockResolvedValue(undefined);
    const payload = { object: 'instagram', entry: [] };

    expect(controller.handleMeta(payload)).toBe('EVENT_RECEIVED');
    await flush();

    expect(mockWebhookService.handleMetaWebhook).toHaveBeenCalledWith(payload);
    expect(errorSpy).not.toHaveBeenCalled();
    expect(unhandled).not.toHaveBeenCalled();
  });

  it('처리가 실패해도 rejection 을 새지 않게 잡아 ERROR 로그로 남긴다', async () => {
    const failure = Object.assign(
      new Error('duplicate key value violates unique constraint "omni_messages_channel_message_id_key"'),
      { code: '23505' },
    );
    mockWebhookService.handleMetaWebhook.mockRejectedValue(failure);

    expect(controller.handleMeta({ object: 'instagram' })).toBe('EVENT_RECEIVED');
    await flush();

    expect(errorSpy).toHaveBeenCalledWith(
      'Failed to process Meta webhook',
      expect.stringContaining('omni_messages_channel_message_id_key'),
    );
    expect(unhandled).not.toHaveBeenCalled();
  });

  it('Error 가 아닌 값으로 실패해도 문자열로 남긴다', async () => {
    mockWebhookService.handleMetaWebhook.mockRejectedValue('boom');

    expect(controller.handleMeta(null)).toBe('EVENT_RECEIVED');
    await flush();

    expect(errorSpy).toHaveBeenCalledWith('Failed to process Meta webhook', 'boom');
    expect(unhandled).not.toHaveBeenCalled();
  });
});
