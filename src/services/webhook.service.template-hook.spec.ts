import { Logger } from '@nestjs/common';
import { WebhookService } from './webhook.service';
import { WhatsAppAdapter } from '../adapters/whatsapp.adapter';
import { WhatsAppCloudAdapter } from '../adapters/whatsapp-cloud.adapter';
import { InstagramAdapter } from '../adapters/instagram.adapter';
import { OmnichannelGateway } from '../gateways/omnichannel.gateway';
import { ConversationService } from './conversation.service';
import { MessageService } from './message.service';
import type {
  IConversation,
  IConversationRepository,
  IMessage,
  IMessageRepository,
  OmnichannelModuleOptions,
} from '../interfaces';
import type { TemplateHookEvent } from '../providers/whatsapp-cloud/template-events';

/**
 * AXRND-188 3차 ②: 템플릿 웹훅 → `onTemplateEvent`. 번호는 북미 가상 대역(555-01xx)만 쓴다.
 */
const BUSINESS = '12125550100';
const CUSTOMER = '12025550142';
const CUSTOMER_ADDR = `whatsapp:+${CUSTOMER}`;
const ACCOUNT = '102290129340398';

const conversation: IConversation = {
  id: 501,
  channel: 'whatsapp',
  channelConversationId: CUSTOMER_ADDR,
  contactIdentifier: CUSTOMER_ADDR,
  contactName: 'Existing Name',
  status: 'open',
  tags: [],
  assignedUserId: null,
  unreadCount: 0,
  lastMessageAt: null,
  lastMessagePreview: null,
  metadata: null,
  channelConfigId: 7,
  clinicId: 3,
  createdAt: new Date('2026-12-10T00:00:00Z'),
  updatedAt: new Date('2026-12-10T00:00:00Z'),
};

const statusChange = (name: string, event = 'APPROVED', id: unknown = 1689556908129832) => ({
  field: 'message_template_status_update',
  value: {
    event,
    message_template_id: id,
    message_template_name: name,
    message_template_language: 'en-US',
    reason: 'NONE',
    message_template_category: 'UTILITY',
  },
});

const messageChange = {
  field: 'messages',
  value: {
    messaging_product: 'whatsapp',
    metadata: { display_phone_number: BUSINESS, phone_number_id: 'PNID' },
    messages: [{ from: CUSTOMER, id: 'wamid.IN1', timestamp: '1765332000', type: 'text', text: { body: 'halo' } }],
  },
};

const payloadOf = (...changes: unknown[]) => ({
  object: 'whatsapp_business_account',
  entry: [{ id: ACCOUNT, time: 1751247548, changes }],
});

describe('WebhookService — 템플릿 웹훅 훅 (AXRND-188 3차 ②)', () => {
  let conversationRepository: jest.Mocked<IConversationRepository>;
  let messageRepository: jest.Mocked<IMessageRepository>;
  let resolver: jest.Mock;
  let onTemplateEvent: jest.Mock;
  let warnSpy: jest.SpyInstance;
  let errorSpy: jest.SpyInstance;
  let service: WebhookService;
  const stored = new Map<string, IMessage>();
  const order: string[] = [];

  const build = (options: Partial<OmnichannelModuleOptions> = {}) => {
    const merged = {
      whatsappCloud: { accessToken: 'module-token' },
      webhookChannelResolver: resolver,
      onTemplateEvent,
      ...options,
    } as OmnichannelModuleOptions;
    service = new WebhookService(
      merged,
      conversationRepository,
      messageRepository,
      undefined,
      new WhatsAppAdapter({} as OmnichannelModuleOptions),
      {} as unknown as InstagramAdapter,
      {
        emitNewMessage: jest.fn(),
        emitConversationUpdate: jest.fn(),
        emitMessageStatusUpdate: jest.fn(),
        emitMessageReaction: jest.fn(),
      } as unknown as OmnichannelGateway,
      {} as unknown as ConversationService,
      { updateStatus: jest.fn() } as unknown as MessageService,
      new WhatsAppCloudAdapter(merged),
    );
  };

  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    errorSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    stored.clear();
    order.length = 0;

    conversationRepository = {
      findAll: jest.fn(),
      findOne: jest.fn().mockResolvedValue(conversation),
      findByChannelConversationId: jest.fn().mockResolvedValue(conversation),
      create: jest.fn(),
      update: jest.fn().mockResolvedValue(conversation),
      assignIfUnassigned: jest.fn(),
      incrementUnreadCount: jest.fn(),
      updateLastMessage: jest.fn(),
    };
    messageRepository = {
      findByConversation: jest.fn(),
      findOne: jest.fn(),
      findByChannelMessageId: jest.fn(async (id: string) => stored.get(id) ?? null),
      create: jest.fn(async (data) => {
        const saved = {
          ...(data as IMessage),
          id: 9100 + stored.size,
          createdAt: new Date('2026-12-10T00:00:00Z'),
        } as IMessage;
        stored.set(saved.channelMessageId, saved);
        order.push(`message:${saved.channelMessageId}`);
        return saved;
      }),
      updateStatus: jest.fn(),
      updateMetadata: jest.fn(),
    };
    resolver = jest.fn().mockResolvedValue({
      channelConfigId: 7,
      clinicId: 3,
      tenantContext: {},
      whatsappProvider: 'meta_cloud',
      whatsappCloud: { phoneNumberId: 'PNID', accessToken: 'channel-token' },
    });
    onTemplateEvent = jest.fn(async (event: TemplateHookEvent) => {
      order.push(`template:${event.templateName}`);
    });
    build();
  });

  afterEach(() => jest.restoreAllMocks());

  it('템플릿 웹훅을 정규화 이벤트로 훅에 넘긴다 — 채널 조회 · 대화 저장소는 건드리지 않는다', async () => {
    await service.handleWhatsAppCloudWebhook(payloadOf(statusChange('order_confirmation')));

    expect(onTemplateEvent).toHaveBeenCalledTimes(1);
    expect(onTemplateEvent.mock.calls[0][0]).toMatchObject({
      type: 'status',
      provider: 'meta_cloud',
      messagingAccountId: ACCOUNT,
      templateId: '1689556908129832',
      templateName: 'order_confirmation',
      status: 'approved',
    });
    expect(resolver).not.toHaveBeenCalled();
    expect(conversationRepository.findByChannelConversationId).not.toHaveBeenCalled();
    expect(messageRepository.create).not.toHaveBeenCalled();
  });

  it('메시지와 섞여 오면 메시지를 먼저 저장하고, 템플릿 이벤트는 온 순서대로 부른다', async () => {
    await service.handleWhatsAppCloudWebhook(
      payloadOf(statusChange('first'), messageChange, statusChange('second', 'PAUSED')),
    );
    expect(order).toEqual(['message:wamid.IN1', 'template:first', 'template:second']);
  });

  describe('실패 · 재전송', () => {
    it('훅이 실패하면 던져서(500) Meta 재전송을 탄다 — 뒤의 템플릿 이벤트는 계속 부른다(3차 ③)', async () => {
      onTemplateEvent.mockRejectedValueOnce(new Error('db down'));
      await expect(
        service.handleWhatsAppCloudWebhook(payloadOf(statusChange('first'), statusChange('second'))),
      ).rejects.toThrow('db down');

      expect(onTemplateEvent.mock.calls.map((c) => c[0].templateName)).toEqual(['first', 'second']);
      const logged = errorSpy.mock.calls.map((c) => String(c[0])).join('\n');
      expect(logged).toContain('template status first/en-US');
      expect(logged).toContain('재전송');
    });

    it('같은 요청이 다시 오면 저장된 메시지는 건너뛰고 템플릿 훅은 다시 부른다(호스트 멱등 전제)', async () => {
      onTemplateEvent.mockRejectedValueOnce(new Error('timeout'));
      const payload = payloadOf(messageChange, statusChange('order_confirmation'));
      await expect(service.handleWhatsAppCloudWebhook(payload)).rejects.toThrow('timeout');
      await service.handleWhatsAppCloudWebhook(payload);

      expect(messageRepository.create).toHaveBeenCalledTimes(1);
      expect(onTemplateEvent).toHaveBeenCalledTimes(2);
    });

    it('실패 로그에 호스트 오류의 긴 숫자열(번호)을 가린다', async () => {
      onTemplateEvent.mockRejectedValueOnce(new Error(`no clinic for ${CUSTOMER}`));
      await expect(service.handleWhatsAppCloudWebhook(payloadOf(statusChange('x')))).rejects.toThrow();
      const logged = errorSpy.mock.calls.map((c) => String(c[0])).join('\n');
      expect(logged).not.toContain(CUSTOMER);
    });
  });

  describe('훅이 없거나 이벤트가 불완전할 때', () => {
    it('훅을 등록하지 않으면 경고만 남기고 끝낸다(200) — 같은 요청의 메시지는 그대로 저장', async () => {
      build({ onTemplateEvent: undefined });
      await expect(
        service.handleWhatsAppCloudWebhook(payloadOf(messageChange, statusChange('a'), statusChange('b'))),
      ).resolves.toBeUndefined();

      expect(messageRepository.create).toHaveBeenCalledTimes(1);
      const warned = warnSpy.mock.calls.map((c) => String(c[0])).join('\n');
      expect(warned).toContain('템플릿 웹훅 2건');
      expect(warned).toContain('onTemplateEvent');
    });

    it('템플릿 웹훅이 없으면 훅도 경고도 없다', async () => {
      await service.handleWhatsAppCloudWebhook(payloadOf(messageChange));
      expect(onTemplateEvent).not.toHaveBeenCalled();
      expect(warnSpy.mock.calls.map((c) => String(c[0])).join('\n')).not.toContain('템플릿 웹훅');
    });

    it('템플릿 id 를 믿을 수 없으면(안전 정수 초과) 경고하고 이름 · 언어로 넘긴다', async () => {
      await service.handleWhatsAppCloudWebhook(payloadOf(statusChange('big', 'APPROVED', 2 ** 53 + 2)));
      expect(onTemplateEvent.mock.calls[0][0]).toMatchObject({ templateId: null, templateName: 'big' });
      expect(warnSpy.mock.calls.map((c) => String(c[0])).join('\n')).toContain('템플릿 id 를 믿을 수 없어');
    });

    it('건너뛴 템플릿 항목(이름 없음)은 훅 없이 건너뛴 항목 로그로', async () => {
      await service.handleWhatsAppCloudWebhook(payloadOf(statusChange('')));
      expect(onTemplateEvent).not.toHaveBeenCalled();
      expect(warnSpy.mock.calls.map((c) => String(c[0])).join('\n')).toContain('템플릿 이름 없음');
    });
  });
});
