import { Logger } from '@nestjs/common';
import { WebhookService, INBOUND_HOOK_METADATA_KEY } from './webhook.service';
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
  InboundMessageHookEvent,
  MessageStatusHookEvent,
  OmnichannelModuleOptions,
  ResolvedChannelConfig,
} from '../interfaces';

/**
 * AXRND-501: 수신 · 상태 이벤트 훅 — Twilio · Cloud API 두 경로에서 같은 모양, 저장 뒤 호출,
 * 실패 시 재전송으로 훅만 다시 부르기. 번호는 북미 가상 대역(555-01xx)만 쓴다.
 */
const BUSINESS = '12125550100';
const CUSTOMER = '12025550142';
const CUSTOMER_ADDR = `whatsapp:+${CUSTOMER}`;
const BUSINESS_ADDR = `whatsapp:+${BUSINESS}`;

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

function messageOf(overrides: Partial<IMessage> = {}): IMessage {
  return {
    id: 9100,
    conversationId: 501,
    channelMessageId: 'wamid.IN1',
    direction: 'inbound',
    senderName: 'Budi',
    senderUserId: null,
    contentType: 'text',
    contentText: 'STOP',
    contentMediaUrl: null,
    status: 'delivered',
    metadata: null,
    createdAt: new Date('2026-12-10T00:00:00Z'),
    ...overrides,
  };
}

function cloudPayload(value: Record<string, unknown>) {
  return {
    object: 'whatsapp_business_account',
    entry: [
      {
        id: 'WABA',
        changes: [
          {
            field: 'messages',
            value: {
              messaging_product: 'whatsapp',
              metadata: { display_phone_number: BUSINESS, phone_number_id: 'PNID' },
              ...value,
            },
          },
        ],
      },
    ],
  };
}

const cloudText = (body: string, id = 'wamid.IN1') =>
  cloudPayload({ messages: [{ from: CUSTOMER, id, timestamp: '1765332000', type: 'text', text: { body } }] });

const cloudButton = (payload: string, text: string) =>
  cloudPayload({
    messages: [
      { from: CUSTOMER, id: 'wamid.BTN1', timestamp: '1765332000', type: 'button', button: { payload, text } },
    ],
  });

const cloudStatus = (status: string, extra: Record<string, unknown> = {}) =>
  cloudPayload({ statuses: [{ id: 'wamid.OUT1', status, recipient_id: CUSTOMER, ...extra }] });

const twilioInbound = (overrides: Record<string, string> = {}) => ({
  MessageSid: 'SM0001',
  AccountSid: 'AC0',
  From: CUSTOMER_ADDR,
  To: BUSINESS_ADDR,
  Body: 'STOP',
  NumMedia: '0',
  ProfileName: 'Budi',
  ...overrides,
});

const channelOf = (overrides: Partial<ResolvedChannelConfig> = {}): ResolvedChannelConfig => ({
  channelConfigId: 7,
  clinicId: 3,
  tenantContext: { branchId: 11 },
  whatsappProvider: 'meta_cloud',
  whatsappCloud: { phoneNumberId: 'PNID', accessToken: 'channel-token' },
  ...overrides,
});

describe('WebhookService — 수신 · 상태 이벤트 훅 (AXRND-501)', () => {
  let conversationRepository: jest.Mocked<IConversationRepository>;
  let messageRepository: jest.Mocked<IMessageRepository>;
  let gateway: {
    emitNewMessage: jest.Mock;
    emitConversationUpdate: jest.Mock;
    emitMessageStatusUpdate: jest.Mock;
    emitMessageReaction: jest.Mock;
  };
  let messageService: { updateStatus: jest.Mock };
  let resolver: jest.Mock;
  let onInboundMessage: jest.Mock;
  let onMessageStatus: jest.Mock;
  let errorSpy: jest.SpyInstance;
  let warnSpy: jest.SpyInstance;
  let service: WebhookService;

  const build = (options: Partial<OmnichannelModuleOptions> = {}) => {
    const merged = {
      whatsappCloud: { accessToken: 'module-token' },
      webhookChannelResolver: resolver,
      onInboundMessage,
      onMessageStatus,
      ...options,
    } as OmnichannelModuleOptions;
    service = new WebhookService(
      merged,
      conversationRepository,
      messageRepository,
      undefined,
      new WhatsAppAdapter({} as OmnichannelModuleOptions),
      {} as unknown as InstagramAdapter,
      gateway as unknown as OmnichannelGateway,
      {} as unknown as ConversationService,
      messageService as unknown as MessageService,
      new WhatsAppCloudAdapter(merged),
    );
  };

  /** 저장소처럼 동작하게: 저장한 메시지를 id 로 다시 찾고, updateMetadata 는 병합한다. */
  const stored = new Map<string, IMessage>();

  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    errorSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    stored.clear();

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
        const saved = messageOf({ ...(data as Partial<IMessage>), id: 9100 + stored.size });
        stored.set(saved.channelMessageId, saved);
        return saved;
      }),
      updateStatus: jest.fn(),
      updateMetadata: jest.fn(async (id: number, patch: Record<string, unknown>) => {
        for (const m of stored.values()) {
          if (m.id === id) m.metadata = { ...(m.metadata ?? {}), ...patch };
        }
      }),
    };
    gateway = {
      emitNewMessage: jest.fn(),
      emitConversationUpdate: jest.fn(),
      emitMessageStatusUpdate: jest.fn(),
      emitMessageReaction: jest.fn(),
    };
    messageService = { updateStatus: jest.fn() };
    resolver = jest.fn().mockResolvedValue(channelOf());
    onInboundMessage = jest.fn();
    onMessageStatus = jest.fn();
    build();
  });

  afterEach(() => jest.restoreAllMocks());

  const lastInbound = (): InboundMessageHookEvent =>
    onInboundMessage.mock.calls[onInboundMessage.mock.calls.length - 1][0];
  const lastStatus = (): MessageStatusHookEvent =>
    onMessageStatus.mock.calls[onMessageStatus.mock.calls.length - 1][0];

  describe('수신 훅 — 두 경로가 같은 모양', () => {
    it('Cloud 수신: 저장한 뒤 공급사 · 채널 · 본문 · 저장된 메시지와 대화를 넘기고 done 으로 표시한다', async () => {
      await service.handleWhatsAppCloudWebhook(cloudText('STOP'));

      expect(onInboundMessage).toHaveBeenCalledTimes(1);
      const event = lastInbound();
      expect(event).toMatchObject({
        channel: 'whatsapp',
        provider: 'meta_cloud',
        channelConfigId: 7,
        clinicId: 3,
        tenantContext: { branchId: 11 },
        businessIdentifier: BUSINESS_ADDR,
        contactIdentifier: CUSTOMER_ADDR,
        text: 'STOP',
        buttonPayload: null,
        buttonText: null,
        conversation: { id: 501 },
        isNewConversation: false,
        isRetry: false,
      });
      expect(event.message.channelMessageId).toBe('wamid.IN1');
      // 훅은 저장 · 화면 알림 뒤에 불린다
      const saveOrder = messageRepository.create.mock.invocationCallOrder[0];
      const emitOrder = gateway.emitNewMessage.mock.invocationCallOrder[0];
      expect(saveOrder).toBeLessThan(onInboundMessage.mock.invocationCallOrder[0]);
      expect(emitOrder).toBeLessThan(onInboundMessage.mock.invocationCallOrder[0]);
      // pending 으로 저장 → done 으로 바꾼다
      expect(messageRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({ metadata: expect.objectContaining({ [INBOUND_HOOK_METADATA_KEY]: 'pending' }) }),
      );
      expect(messageRepository.updateMetadata).toHaveBeenCalledWith(event.message.id, {
        [INBOUND_HOOK_METADATA_KEY]: 'done',
      });
    });

    it('Twilio 수신(실제 어댑터): 같은 모양에 provider 만 twilio', async () => {
      resolver.mockResolvedValue(channelOf({ whatsappProvider: 'twilio' }));

      await service.handleTwilioWebhook(twilioInbound());

      expect(lastInbound()).toMatchObject({
        channel: 'whatsapp',
        provider: 'twilio',
        channelConfigId: 7,
        clinicId: 3,
        businessIdentifier: BUSINESS_ADDR,
        contactIdentifier: CUSTOMER_ADDR,
        text: 'STOP',
        isRetry: false,
      });
      expect(lastInbound().message.channelMessageId).toBe('SM0001');
    });

    it('버튼 응답의 payload · 제목을 두 경로 모두 같은 칸으로 넘긴다', async () => {
      await service.handleWhatsAppCloudWebhook(cloudButton('OPT_OUT', 'Stop promotions'));
      expect(lastInbound()).toMatchObject({ buttonPayload: 'OPT_OUT', buttonText: 'Stop promotions' });

      resolver.mockResolvedValue(channelOf({ whatsappProvider: 'twilio' }));
      await service.handleTwilioWebhook(
        twilioInbound({ MessageSid: 'SM0002', Body: 'Stop promotions', ButtonPayload: 'OPT_OUT', ButtonText: 'Stop promotions' }),
      );
      expect(lastInbound()).toMatchObject({ provider: 'twilio', buttonPayload: 'OPT_OUT', buttonText: 'Stop promotions' });
    });

    it('새 대화면 isNewConversation 이 true', async () => {
      conversationRepository.findByChannelConversationId.mockResolvedValue(null);
      conversationRepository.findByContactIdentifier = jest.fn().mockResolvedValue(null);
      conversationRepository.create.mockResolvedValue({ ...conversation, id: 777 });
      conversationRepository.update.mockResolvedValue({ ...conversation, id: 777 });

      await service.handleWhatsAppCloudWebhook(cloudText('Halo'));

      expect(lastInbound()).toMatchObject({ isNewConversation: true, conversation: { id: 777 } });
    });
  });

  describe('부르지 않는 경우', () => {
    it('번호의 공급사와 다른 경로로 온 수신(병행 기간 중복)은 저장도 훅도 없다', async () => {
      resolver.mockResolvedValue(channelOf({ whatsappProvider: 'twilio' }));
      await service.handleWhatsAppCloudWebhook(cloudText('STOP'));

      resolver.mockResolvedValue(channelOf({ whatsappProvider: 'meta_cloud' }));
      await service.handleTwilioWebhook(twilioInbound());

      expect(messageRepository.create).not.toHaveBeenCalled();
      expect(onInboundMessage).not.toHaveBeenCalled();
    });

    it('발신(outbound) 메시지는 부르지 않고 pending 도 남기지 않는다', async () => {
      resolver.mockResolvedValue(channelOf({ whatsappProvider: 'twilio' }));
      const options = {
        webhookChannelResolver: resolver,
        onInboundMessage,
        twilio: { accountSid: 'AC0', authToken: 'x', whatsappNumber: BUSINESS_ADDR },
      } as OmnichannelModuleOptions;
      service = new WebhookService(
        options,
        conversationRepository,
        messageRepository,
        undefined,
        new WhatsAppAdapter(options),
        {} as unknown as InstagramAdapter,
        gateway as unknown as OmnichannelGateway,
        {} as unknown as ConversationService,
        messageService as unknown as MessageService,
      );
      // 비즈니스 번호에서 나간 메시지(From = 비즈니스)
      await service.handleTwilioWebhook(
        twilioInbound({ MessageSid: 'SM0003', From: BUSINESS_ADDR, To: CUSTOMER_ADDR, Body: 'hello' }),
      );

      const created = messageRepository.create.mock.calls[0][0] as Partial<IMessage>;
      expect(created.direction).toBe('outbound');
      expect(created.metadata?.[INBOUND_HOOK_METADATA_KEY]).toBeUndefined();
      expect(onInboundMessage).not.toHaveBeenCalled();
    });

    it('훅을 등록하지 않으면 metadata 에 아무것도 더하지 않는다(기존 동작 그대로)', async () => {
      build({ onInboundMessage: undefined });
      await service.handleWhatsAppCloudWebhook(cloudText('STOP'));

      const created = messageRepository.create.mock.calls[0][0] as Partial<IMessage>;
      expect(created.metadata?.[INBOUND_HOOK_METADATA_KEY]).toBeUndefined();
      expect(messageRepository.updateMetadata).not.toHaveBeenCalled();
    });
  });

  describe('실패 · 재전송', () => {
    it('Cloud: 훅이 실패하면 던져서(500) Meta 재전송을 타고, 다시 오면 저장은 건너뛰고 훅만 다시 부른다', async () => {
      onInboundMessage.mockRejectedValueOnce(new Error('opt-out update failed'));

      await expect(service.handleWhatsAppCloudWebhook(cloudText('STOP'))).rejects.toThrow('opt-out update failed');
      expect(stored.get('wamid.IN1')?.metadata?.[INBOUND_HOOK_METADATA_KEY]).toBe('pending');

      // Meta 재전송 — 같은 payload
      await service.handleWhatsAppCloudWebhook(cloudText('STOP'));

      expect(messageRepository.create).toHaveBeenCalledTimes(1);
      expect(gateway.emitNewMessage).toHaveBeenCalledTimes(1);
      expect(onInboundMessage).toHaveBeenCalledTimes(2);
      expect(lastInbound()).toMatchObject({
        provider: 'meta_cloud',
        text: 'STOP',
        channelConfigId: 7,
        clinicId: 3,
        tenantContext: { branchId: 11 },
        conversation: { id: 501 },
        isNewConversation: false,
        isRetry: true,
      });
      expect(stored.get('wamid.IN1')?.metadata?.[INBOUND_HOOK_METADATA_KEY]).toBe('done');
      expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('Inbound hook failed for wamid.IN1'));
    });

    it('done 인 메시지가 다시 오면 훅을 부르지 않는다', async () => {
      await service.handleWhatsAppCloudWebhook(cloudText('STOP'));
      await service.handleWhatsAppCloudWebhook(cloudText('STOP'));
      expect(onInboundMessage).toHaveBeenCalledTimes(1);
    });

    it('표시가 없는 메시지(훅 등록 전에 저장된 것)가 다시 오면 훅을 부르지 않는다', async () => {
      stored.set('wamid.IN1', messageOf({ metadata: { provider: 'meta_cloud' } }));
      await service.handleWhatsAppCloudWebhook(cloudText('STOP'));
      expect(onInboundMessage).not.toHaveBeenCalled();
      expect(messageRepository.create).not.toHaveBeenCalled();
    });

    it('done 표시가 실패해도 던진다 — 재전송 때 훅을 다시 부른다(멱등 전제)', async () => {
      messageRepository.updateMetadata!.mockRejectedValueOnce(new Error('db timeout'));
      await expect(service.handleWhatsAppCloudWebhook(cloudText('STOP'))).rejects.toThrow('db timeout');
      await service.handleWhatsAppCloudWebhook(cloudText('STOP'));
      expect(onInboundMessage).toHaveBeenCalledTimes(2);
      expect(stored.get('wamid.IN1')?.metadata?.[INBOUND_HOOK_METADATA_KEY]).toBe('done');
    });

    it('다시 부를 때 대화를 못 찾으면 경고만 남기고 끝낸다', async () => {
      stored.set('wamid.IN1', messageOf({ metadata: { [INBOUND_HOOK_METADATA_KEY]: 'pending' } }));
      conversationRepository.findOne.mockResolvedValue(null);

      await expect(service.handleWhatsAppCloudWebhook(cloudText('STOP'))).resolves.toBeUndefined();

      expect(onInboundMessage).not.toHaveBeenCalled();
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('Inbound hook retry skipped'));
    });

    it('다시 부를 때 채널 조회가 실패하면 던진다(Cloud) — 다음 재전송을 기다린다', async () => {
      stored.set('wamid.IN1', messageOf({ metadata: { [INBOUND_HOOK_METADATA_KEY]: 'pending' } }));
      resolver.mockRejectedValueOnce(new Error('resolver down'));

      await expect(service.handleWhatsAppCloudWebhook(cloudText('STOP'))).rejects.toThrow('resolver down');
      expect(onInboundMessage).not.toHaveBeenCalled();
    });

    it('Twilio: 훅이 실패해도 던지지 않는다(다시 오지 않는다) — 메시지는 저장돼 있고 pending 이 남는다', async () => {
      resolver.mockResolvedValue(channelOf({ whatsappProvider: 'twilio' }));
      onInboundMessage.mockRejectedValueOnce(new Error('opt-out update failed'));

      await expect(service.handleTwilioWebhook(twilioInbound())).resolves.toBeUndefined();

      expect(stored.get('SM0001')?.metadata?.[INBOUND_HOOK_METADATA_KEY]).toBe('pending');
      expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('(재전송 없음)'));
    });

    it('updateMetadata 가 없는 저장소면 경고하고, 실패한 훅을 다시 부르지 않는다', async () => {
      delete messageRepository.updateMetadata;
      build();
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('updateMetadata 가 없다'));

      onInboundMessage.mockRejectedValueOnce(new Error('boom'));
      await expect(service.handleWhatsAppCloudWebhook(cloudText('STOP'))).rejects.toThrow('boom');
      const created = messageRepository.create.mock.calls[0][0] as Partial<IMessage>;
      expect(created.metadata?.[INBOUND_HOOK_METADATA_KEY]).toBeUndefined();

      await service.handleWhatsAppCloudWebhook(cloudText('STOP'));
      expect(onInboundMessage).toHaveBeenCalledTimes(1);
    });

    it('실패 로그에 고객 번호 · 본문을 남기지 않는다 — 호스트 오류 메시지에 번호가 실려 와도 가린다', async () => {
      onInboundMessage.mockRejectedValueOnce(new Error(`opt-out update failed for ${CUSTOMER_ADDR}`));
      await expect(service.handleWhatsAppCloudWebhook(cloudText('STOP please'))).rejects.toThrow();
      const logged = errorSpy.mock.calls.map((c) => String(c[0])).join('\n');
      expect(logged).not.toContain(CUSTOMER);
      expect(logged).not.toContain('STOP please');
      expect(logged).toContain('opt-out update failed for whatsapp:+*******0142');
    });

    it('상태 훅 실패 로그도 번호를 가린다', async () => {
      messageRepository.findByChannelMessageId.mockResolvedValue(null);
      onMessageStatus.mockRejectedValueOnce(new Error(`no row for ${CUSTOMER}`));
      await expect(service.handleWhatsAppCloudWebhook(cloudStatus('failed', { errors: [{ code: 131026 }] }))).rejects.toThrow();
      const logged = errorSpy.mock.calls.map((c) => String(c[0])).join('\n');
      expect(logged).not.toContain(CUSTOMER);
    });
  });

  describe('본문 경계값', () => {
    it('미디어만 온 메시지는 text 가 null', async () => {
      build({ mediaUploader: jest.fn().mockResolvedValue('https://cdn.example/x.jpg') });
      await service.handleWhatsAppCloudWebhook(
        cloudPayload({
          messages: [
            { from: CUSTOMER, id: 'wamid.IMG1', timestamp: '1765332000', type: 'image', image: { id: 'MEDIA1', mime_type: 'image/jpeg' } },
          ],
        }),
      );
      expect(lastInbound()).toMatchObject({ text: null, buttonPayload: null });
    });

    it('유니코드 본문은 그대로', async () => {
      await service.handleWhatsAppCloudWebhook(cloudText('BERHENTI 🙏 그만'));
      expect(lastInbound().text).toBe('BERHENTI 🙏 그만');
    });
  });

  describe('상태 훅', () => {
    beforeEach(() => {
      messageRepository.findByChannelMessageId.mockImplementation(async (id: string) =>
        id === 'wamid.OUT1' || id === 'SM0001' ? messageOf({ channelMessageId: id, direction: 'outbound', status: 'sent' }) : null,
      );
    });

    it('Cloud failed: 상태 반영 뒤 오류 코드 · 분류 · 메시지를 넘긴다', async () => {
      await service.handleWhatsAppCloudWebhook(
        cloudStatus('failed', { errors: [{ code: 131049, title: 'not delivered' }] }),
      );

      expect(messageService.updateStatus.mock.invocationCallOrder[0]).toBeLessThan(
        onMessageStatus.mock.invocationCallOrder[0],
      );
      expect(lastStatus()).toMatchObject({
        channel: 'whatsapp',
        provider: 'meta_cloud',
        messageId: 'wamid.OUT1',
        status: 'failed',
        errorCode: 131049,
        errorMessage: 'not delivered',
        errorCategory: 'marketing_not_delivered',
        message: { channelMessageId: 'wamid.OUT1' },
      });
    });

    it('Twilio 실패 콜백(실제 어댑터)도 같은 모양 — 분류는 Twilio 코드로', async () => {
      await service.handleTwilioWebhook({
        SmsStatus: 'undelivered',
        MessageStatus: 'undelivered',
        MessageSid: 'SM0001',
        ErrorCode: '63049',
        From: BUSINESS_ADDR,
        To: CUSTOMER_ADDR,
      });

      expect(lastStatus()).toMatchObject({
        provider: 'twilio',
        messageId: 'SM0001',
        errorCode: 63049,
        errorCategory: 'marketing_not_delivered',
      });
    });

    it('오류 없는 상태는 errorCode · errorCategory 가 null', async () => {
      await service.handleWhatsAppCloudWebhook(cloudStatus('delivered'));
      expect(lastStatus()).toMatchObject({ status: 'delivered', errorCode: null, errorMessage: null, errorCategory: null });
    });

    it('우리 저장소에 없는 메시지의 상태도 부른다(message 는 null)', async () => {
      messageRepository.findByChannelMessageId.mockResolvedValue(null);
      await service.handleWhatsAppCloudWebhook(cloudStatus('failed', { errors: [{ code: 131026 }] }));
      expect(lastStatus()).toMatchObject({ message: null, status: 'failed' });
    });

    it('역행이라 건너뛴 상태는 부르지 않는다', async () => {
      messageRepository.findByChannelMessageId.mockResolvedValue(
        messageOf({ channelMessageId: 'wamid.OUT1', direction: 'outbound', status: 'read' }),
      );
      await service.handleWhatsAppCloudWebhook(cloudStatus('delivered'));
      expect(onMessageStatus).not.toHaveBeenCalled();
    });

    it('Cloud: 훅이 실패하면 던진다 — 재전송된 같은 상태로 다시 부른다', async () => {
      onMessageStatus.mockRejectedValueOnce(new Error('slack down'));
      const payload = cloudStatus('failed', { errors: [{ code: 131049 }] });

      await expect(service.handleWhatsAppCloudWebhook(payload)).rejects.toThrow('slack down');
      await service.handleWhatsAppCloudWebhook(payload);

      expect(onMessageStatus).toHaveBeenCalledTimes(2);
      expect(messageService.updateStatus).toHaveBeenCalledTimes(2);
    });

    it('Twilio: 훅이 실패해도 던지지 않는다', async () => {
      onMessageStatus.mockRejectedValueOnce(new Error('slack down'));
      await expect(
        service.handleTwilioWebhook({ SmsStatus: 'failed', MessageSid: 'SM0001', ErrorCode: '63016', From: BUSINESS_ADDR, To: CUSTOMER_ADDR }),
      ).resolves.toBeUndefined();
      expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('Status hook failed for SM0001'));
    });

    describe('biz_opaque_callback_data (AXRND-506)', () => {
      it.each(['sent', 'delivered', 'read', 'failed'])(
        'Cloud %s: 보낼 때 실은 값을 그대로 넘긴다 — 우리 저장소에 없는 메시지(대량 발송)도',
        async (status) => {
          messageRepository.findByChannelMessageId.mockResolvedValue(null);
          await service.handleWhatsAppCloudWebhook(
            cloudStatus(status, { biz_opaque_callback_data: 'mvbc:production:12:3456' }),
          );
          expect(lastStatus()).toMatchObject({
            status,
            message: null,
            bizOpaqueCallbackData: 'mvbc:production:12:3456',
          });
        },
      );

      it('싣지 않은 상태는 null', async () => {
        await service.handleWhatsAppCloudWebhook(cloudStatus('delivered'));
        expect(lastStatus().bizOpaqueCallbackData).toBeNull();
      });

      it('Twilio 상태 콜백은 null', async () => {
        await service.handleTwilioWebhook({
          SmsStatus: 'delivered',
          MessageStatus: 'delivered',
          MessageSid: 'SM0001',
          From: BUSINESS_ADDR,
          To: CUSTOMER_ADDR,
        });
        expect(lastStatus()).toMatchObject({ provider: 'twilio', bizOpaqueCallbackData: null });
      });

      it('역행이라 건너뛴 상태는 opaque 가 있어도 부르지 않는다(기존 규칙 그대로)', async () => {
        messageRepository.findByChannelMessageId.mockResolvedValue(
          messageOf({ channelMessageId: 'wamid.OUT1', direction: 'outbound', status: 'read' }),
        );
        await service.handleWhatsAppCloudWebhook(cloudStatus('delivered', { biz_opaque_callback_data: 'x' }));
        expect(onMessageStatus).not.toHaveBeenCalled();
      });
    });

    it('훅을 등록하지 않으면 아무것도 안 바뀐다', async () => {
      build({ onMessageStatus: undefined });
      await service.handleWhatsAppCloudWebhook(cloudStatus('delivered'));
      expect(messageService.updateStatus).toHaveBeenCalledWith('wamid.OUT1', 'delivered', undefined);
      expect(onMessageStatus).not.toHaveBeenCalled();
    });
  });
});
