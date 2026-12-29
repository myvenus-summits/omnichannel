import { Logger } from '@nestjs/common';
import { WebhookService, isStatusRegression } from './webhook.service';
import { safeFileName } from '../utils/redact';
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
  ResolvedChannelConfig,
} from '../interfaces';

/**
 * AXRND-188: WhatsApp Cloud API 수신 · 병행 기간 공급사 경로 거르기 · 수신 미디어 · 상태 역행 · 반응 교체.
 * 번호는 북미 가상 대역(555-01xx)만 쓴다.
 */
const BUSINESS = '12125550100';
const CUSTOMER = '12025550142';
const CUSTOMER_ADDR = `whatsapp:+${CUSTOMER}`;

const conversationRepository: jest.Mocked<IConversationRepository> = {
  findAll: jest.fn(),
  findOne: jest.fn(),
  findByChannelConversationId: jest.fn(),
  create: jest.fn(),
  update: jest.fn(),
  assignIfUnassigned: jest.fn(),
  incrementUnreadCount: jest.fn(),
  updateLastMessage: jest.fn(),
};

const messageRepository: jest.Mocked<IMessageRepository> = {
  findByConversation: jest.fn(),
  findOne: jest.fn(),
  findByChannelMessageId: jest.fn(),
  create: jest.fn(),
  updateStatus: jest.fn(),
  updateMetadata: jest.fn(),
};

const twilioAdapter = { parseWebhookPayload: jest.fn(), channel: 'whatsapp' as const };
const gateway = {
  emitNewMessage: jest.fn(),
  emitConversationUpdate: jest.fn(),
  emitMessageStatusUpdate: jest.fn(),
  emitMessageReaction: jest.fn(),
};
const messageService = { updateStatus: jest.fn() };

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
    id: 9001,
    conversationId: 501,
    channelMessageId: 'wamid.OUT1',
    direction: 'outbound',
    senderName: 'Staff',
    senderUserId: 1,
    contentType: 'text',
    contentText: 'x',
    contentMediaUrl: null,
    status: 'sent',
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

const textMessage = (id = 'wamid.IN1', body = 'Halo') => ({
  from: CUSTOMER,
  id,
  timestamp: '1765332000',
  type: 'text',
  text: { body },
});

const cloudChannel = (overrides: Partial<ResolvedChannelConfig> = {}): ResolvedChannelConfig => ({
  channelConfigId: 7,
  clinicId: 3,
  whatsappProvider: 'meta_cloud',
  whatsappCloud: { phoneNumberId: 'PNID', accessToken: 'channel-token' },
  ...overrides,
});

describe('WebhookService — WhatsApp Cloud API (AXRND-188)', () => {
  let service: WebhookService;
  let cloudAdapter: WhatsAppCloudAdapter;
  let resolver: jest.Mock;
  let mediaUploader: jest.Mock;
  let logSpy: jest.SpyInstance;
  let warnSpy: jest.SpyInstance;

  const build = (options: Partial<OmnichannelModuleOptions> = {}) => {
    const merged = {
      whatsappCloud: { accessToken: 'module-token' },
      webhookChannelResolver: resolver,
      mediaUploader,
      ...options,
    } as OmnichannelModuleOptions;
    cloudAdapter = new WhatsAppCloudAdapter(merged);
    service = new WebhookService(
      merged,
      conversationRepository,
      messageRepository,
      undefined,
      twilioAdapter as unknown as WhatsAppAdapter,
      {} as unknown as InstagramAdapter,
      gateway as unknown as OmnichannelGateway,
      {} as unknown as ConversationService,
      messageService as unknown as MessageService,
      cloudAdapter,
    );
  };

  beforeEach(() => {
    jest.resetAllMocks();
    logSpy = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    resolver = jest.fn().mockResolvedValue(cloudChannel());
    mediaUploader = jest.fn();
    build();

    messageRepository.findByChannelMessageId.mockResolvedValue(null);
    conversationRepository.findByChannelConversationId.mockResolvedValue(null);
    conversationRepository.create.mockImplementation(async (data) => ({ ...conversation, ...data, id: 501 }) as IConversation);
    conversationRepository.update.mockImplementation(async () => conversation);
    messageRepository.create.mockImplementation(async (data) => messageOf({ ...data, id: 9100 } as Partial<IMessage>));
  });

  afterEach(() => jest.restoreAllMocks());

  describe('수신 · 공급사 경로 거르기', () => {
    it('Cloud 번호로 온 메시지를 Twilio 와 같은 식별자로 저장한다', async () => {
      await service.handleWhatsAppCloudWebhook(
        cloudPayload({ contacts: [{ profile: { name: 'Budi' }, wa_id: CUSTOMER }], messages: [textMessage()] }),
      );

      expect(resolver).toHaveBeenCalledWith('whatsapp', `whatsapp:+${BUSINESS}`);
      expect(conversationRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          channel: 'whatsapp',
          channelConversationId: CUSTOMER_ADDR,
          contactIdentifier: CUSTOMER_ADDR,
          contactName: 'Budi',
          channelConfigId: 7,
          clinicId: 3,
        }),
      );
      expect(messageRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          channelMessageId: 'wamid.IN1',
          direction: 'inbound',
          contentText: 'Halo',
          metadata: expect.objectContaining({ provider: 'meta_cloud', waId: CUSTOMER }),
        }),
      );
      expect(gateway.emitNewMessage).toHaveBeenCalled();
    });

    it('번호가 아직 Twilio 면 Cloud 경로로 온 같은 메시지를 버린다(병행 기간 중복 막기)', async () => {
      resolver.mockResolvedValue(cloudChannel({ whatsappProvider: 'twilio' }));

      await service.handleWhatsAppCloudWebhook(cloudPayload({ messages: [textMessage()] }));

      expect(messageRepository.create).not.toHaveBeenCalled();
      expect(conversationRepository.create).not.toHaveBeenCalled();
    });

    it('whatsappProvider 를 안 주면 twilio 로 본다 — 기존 채널은 아무것도 안 바뀐다', async () => {
      resolver.mockResolvedValue(cloudChannel({ whatsappProvider: undefined }));
      await service.handleWhatsAppCloudWebhook(cloudPayload({ messages: [textMessage()] }));
      expect(messageRepository.create).not.toHaveBeenCalled();
    });

    it('채널 조회가 예외를 던지면 다시 던진다 — 200 으로 버리지 않고 Meta 재전송을 탄다', async () => {
      resolver.mockRejectedValue(new Error('db timeout'));
      await expect(
        service.handleWhatsAppCloudWebhook(cloudPayload({ messages: [textMessage()] })),
      ).rejects.toThrow('db timeout');
      expect(messageRepository.create).not.toHaveBeenCalled();
    });

    it('Twilio 경로는 채널 조회가 실패해도 지금처럼 저장한다', async () => {
      resolver.mockRejectedValue(new Error('db timeout'));
      twilioAdapter.parseWebhookPayload.mockReturnValue({
        type: 'message',
        channelConversationId: CUSTOMER_ADDR,
        contactIdentifier: CUSTOMER_ADDR,
        channelAccountId: `whatsapp:+${BUSINESS}`,
        message: {
          channelMessageId: 'SM9',
          direction: 'inbound',
          senderName: 'x',
          contentType: 'text',
          contentText: 'x',
          timestamp: new Date(),
        },
      });
      await service.handleTwilioWebhook({});
      expect(messageRepository.create).toHaveBeenCalledWith(expect.objectContaining({ channelMessageId: 'SM9' }));
    });

    it('채널을 못 찾으면(resolver null) 저장하지 않는다', async () => {
      resolver.mockResolvedValue(null);
      await service.handleWhatsAppCloudWebhook(cloudPayload({ messages: [textMessage()] }));
      expect(messageRepository.create).not.toHaveBeenCalled();
    });

    it('번호가 Cloud 로 넘어갔으면 Twilio 경로로 온 수신을 버리고, 아니면 지금처럼 저장한다', async () => {
      const twilioEvent = {
        type: 'message' as const,
        channelConversationId: CUSTOMER_ADDR,
        contactIdentifier: CUSTOMER_ADDR,
        channelAccountId: `whatsapp:+${BUSINESS}`,
        message: {
          channelMessageId: 'SM1',
          direction: 'inbound' as const,
          senderName: 'Budi',
          contentType: 'text' as const,
          contentText: 'Halo',
          timestamp: new Date(),
        },
      };
      twilioAdapter.parseWebhookPayload.mockReturnValue(twilioEvent);

      await service.handleTwilioWebhook({}, cloudChannel());
      expect(messageRepository.create).not.toHaveBeenCalled();

      await service.handleTwilioWebhook({}, cloudChannel({ whatsappProvider: undefined }));
      expect(messageRepository.create).toHaveBeenCalledWith(expect.objectContaining({ channelMessageId: 'SM1' }));
    });

    it('한 요청의 메시지를 순서대로 하나씩 처리한다', async () => {
      const order: string[] = [];
      messageRepository.create.mockImplementation(async (data) => {
        order.push(`start:${data.channelMessageId}`);
        await new Promise((r) => setImmediate(r));
        order.push(`end:${data.channelMessageId}`);
        return messageOf(data as Partial<IMessage>);
      });

      await service.handleWhatsAppCloudWebhook(
        cloudPayload({ messages: [textMessage('wamid.A'), textMessage('wamid.B')] }),
      );

      expect(order).toEqual(['start:wamid.A', 'end:wamid.A', 'start:wamid.B', 'end:wamid.B']);
    });

    it('이미 저장된 메시지(Meta 재전송)는 건너뛴다', async () => {
      messageRepository.findByChannelMessageId.mockResolvedValue(messageOf({ channelMessageId: 'wamid.IN1' }));
      await service.handleWhatsAppCloudWebhook(cloudPayload({ messages: [textMessage()] }));
      expect(messageRepository.create).not.toHaveBeenCalled();
    });

    it('저장 오류는 삼키지 않고 올린다 — 컨트롤러가 500 을 주고 Meta 가 다시 보낸다', async () => {
      messageRepository.create.mockRejectedValue(new Error('connection terminated'));
      await expect(
        service.handleWhatsAppCloudWebhook(cloudPayload({ messages: [textMessage()] })),
      ).rejects.toThrow('connection terminated');
    });

    it('건너뛴 항목은 개수만 경고로 — 고객 정보 없이', async () => {
      await service.handleWhatsAppCloudWebhook(
        cloudPayload({
          contacts: [{ profile: { name: 'Secret Name' } }],
          messages: [
            { id: 'wamid.X', timestamp: '1', type: 'text', text: { body: 'rahasia' } },
            { id: 'wamid.Y', timestamp: '1', type: 'text', text: { body: 'rahasia' } },
          ],
        }),
      );
      const warned = JSON.stringify(warnSpy.mock.calls);
      expect(warned).toContain('×2');
      // 모양을 모르는 항목은 키 이름만 남긴다(AXRND-507).
      expect(warned).toContain('keys=id|text|timestamp|type');
      expect(warned).not.toMatch(/Secret Name|rahasia/);
    });

    describe('번호 없는 고객(BSUID, AXRND-507)', () => {
      const BSUID = 'US.13491208655302741918';
      const BSUID_ADDR = `whatsapp:${BSUID}`;
      const bsuidPayload = () =>
        cloudPayload({
          contacts: [{ profile: { name: 'Pablo M.', username: '@pablomorales' }, user_id: BSUID }],
          messages: [{ from_user_id: BSUID, id: 'wamid.B1', timestamp: '1765332000', type: 'text', text: { body: 'Halo' } }],
        });

      it('whatsapp:<BSUID> 대화로 저장한다 — 경고 없이', async () => {
        await service.handleWhatsAppCloudWebhook(bsuidPayload());

        expect(conversationRepository.findByChannelConversationId).toHaveBeenCalledWith(BSUID_ADDR, 7);
        expect(conversationRepository.create).toHaveBeenCalledWith(
          expect.objectContaining({ channelConversationId: BSUID_ADDR, contactIdentifier: BSUID_ADDR, contactName: 'Pablo M.' }),
        );
        expect(messageRepository.create).toHaveBeenCalledWith(
          expect.objectContaining({
            channelMessageId: 'wamid.B1',
            contentText: 'Halo',
            metadata: expect.objectContaining({ provider: 'meta_cloud', userId: BSUID }),
          }),
        );
        expect(JSON.stringify(warnSpy.mock.calls)).not.toContain('건너뛴 항목');
      });

      it('Twilio 때 열린 대화(whatsapp:<BSUID>)에 이어 붙는다', async () => {
        conversationRepository.findByChannelConversationId.mockResolvedValue({
          ...conversation,
          channelConversationId: BSUID_ADDR,
          contactIdentifier: BSUID_ADDR,
        });

        await service.handleWhatsAppCloudWebhook(bsuidPayload());

        expect(conversationRepository.create).not.toHaveBeenCalled();
        expect(messageRepository.create).toHaveBeenCalledWith(expect.objectContaining({ conversationId: 501 }));
      });

      it('번호가 아직 Twilio 면 BSUID 고객의 Cloud 사본도 버린다(병행 기간)', async () => {
        resolver.mockResolvedValue(cloudChannel({ whatsappProvider: 'twilio' }));

        await service.handleWhatsAppCloudWebhook(bsuidPayload());

        expect(messageRepository.create).not.toHaveBeenCalled();
        expect(JSON.stringify(logSpy.mock.calls)).toContain('Skip meta_cloud inbound wamid.B1');
      });
    });

    it('Cloud 어댑터가 등록되지 않았으면 던진다', async () => {
      service = new WebhookService(
        {} as OmnichannelModuleOptions,
        conversationRepository,
        messageRepository,
        undefined,
        twilioAdapter as unknown as WhatsAppAdapter,
        {} as unknown as InstagramAdapter,
        gateway as unknown as OmnichannelGateway,
        {} as unknown as ConversationService,
        messageService as unknown as MessageService,
      );
      await expect(service.handleWhatsAppCloudWebhook(cloudPayload({}))).rejects.toThrow('WhatsAppCloudAdapter');
    });

    it('/webhooks/meta 로 온 WhatsApp 웹훅은 처리하지 않고 경고만', async () => {
      await service.handleMetaWebhook(cloudPayload({ messages: [textMessage()] }));
      expect(messageRepository.create).not.toHaveBeenCalled();
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('/webhooks/whatsapp-cloud'));
    });

    it('이름을 채운 로그에 고객 이름을 남기지 않는다', async () => {
      conversationRepository.findByChannelConversationId.mockResolvedValue({ ...conversation, contactName: null });
      await service.handleWhatsAppCloudWebhook(
        cloudPayload({ contacts: [{ profile: { name: 'Budi Santoso' }, wa_id: CUSTOMER }], messages: [textMessage()] }),
      );
      expect(conversationRepository.update).toHaveBeenCalledWith(501, { contactName: 'Budi Santoso' });
      expect(JSON.stringify(logSpy.mock.calls)).not.toContain('Budi Santoso');
      expect(JSON.stringify(logSpy.mock.calls)).not.toContain(CUSTOMER);
    });
  });

  describe('대화 최신 시각', () => {
    // textMessage 의 timestamp 1765332000 = 2025-12-10T02:00:00Z
    it('더 새 메시지가 이미 반영된 뒤 늦게 온(재전송) 메시지는 최신 시각 · 미리보기를 되돌리지 않는다', async () => {
      const newer = new Date('2025-12-10T03:00:00Z');
      conversationRepository.findByChannelConversationId.mockResolvedValue({
        ...conversation,
        lastMessageAt: newer,
        lastMessagePreview: '나중 메시지',
        lastInboundAt: newer,
        unreadCount: 1,
      });

      await service.handleWhatsAppCloudWebhook(cloudPayload({ messages: [textMessage('wamid.LATE', '앞 메시지')] }));

      const update = conversationRepository.update.mock.calls[0][1] as Record<string, unknown>;
      expect(update).not.toHaveProperty('lastMessageAt');
      expect(update).not.toHaveProperty('lastMessagePreview');
      expect(update).not.toHaveProperty('lastInboundAt');
      expect(update.unreadCount).toBe(2);
    });

    it('더 새 메시지면 최신 시각 · 미리보기 · 마지막 수신 시각을 바꾼다', async () => {
      const older = new Date('2025-12-10T01:00:00Z');
      conversationRepository.findByChannelConversationId.mockResolvedValue({
        ...conversation,
        lastMessageAt: older,
        lastInboundAt: older,
      });

      await service.handleWhatsAppCloudWebhook(cloudPayload({ messages: [textMessage('wamid.NEW', '새 메시지')] }));

      const update = conversationRepository.update.mock.calls[0][1] as Record<string, unknown>;
      expect(update.lastMessageAt).toEqual(new Date(1765332000 * 1000));
      expect(update.lastMessagePreview).toBe('새 메시지');
      expect(update.lastInboundAt).toEqual(new Date(1765332000 * 1000));
    });

    it('저장된 시각이 문자열이어도 비교한다 · 같은 시각이면 바꾼다', async () => {
      conversationRepository.findByChannelConversationId.mockResolvedValue({
        ...conversation,
        lastMessageAt: '2025-12-10T02:00:00.000Z' as unknown as Date,
      });

      await service.handleWhatsAppCloudWebhook(cloudPayload({ messages: [textMessage('wamid.SAME', '같은 초')] }));

      const update = conversationRepository.update.mock.calls[0][1] as Record<string, unknown>;
      expect(update.lastMessagePreview).toBe('같은 초');
    });
  });

  describe('수신 미디어', () => {
    const imageMessage = {
      from: CUSTOMER,
      id: 'wamid.IMG',
      timestamp: '1765332000',
      type: 'image',
      image: { id: 'MEDIA1', mime_type: 'image/jpeg', caption: 'foto' },
    };

    describe('내려받을 토큰', () => {
      const credsResolver = jest.fn();
      const tokenUsed = () => (download.mock.calls[0]?.[1] as { whatsappCloud?: { accessToken?: string } })?.whatsappCloud?.accessToken;
      let download: jest.SpyInstance;

      beforeEach(() => {
        credsResolver.mockReset();
        build({ whatsappCloud: {}, channelCredentialsResolver: credsResolver });
        download = jest
          .spyOn(cloudAdapter, 'downloadMedia')
          .mockResolvedValue({ data: Buffer.from([1]), mimeType: 'image/jpeg' });
        mediaUploader.mockResolvedValue('https://storage.example/m/t.jpg');
      });

      it('수신 채널 조회에 토큰이 없으면 발송용 channelCredentialsResolver 의 토큰을 쓴다', async () => {
        resolver.mockResolvedValue(cloudChannel({ whatsappCloud: { phoneNumberId: 'PNID' } }));
        credsResolver.mockResolvedValue({ whatsappCloud: { accessToken: 'send-token', phoneNumberId: 'PNID' } });

        await service.handleWhatsAppCloudWebhook(cloudPayload({ messages: [imageMessage] }));

        expect(credsResolver).toHaveBeenCalledWith(7);
        expect(tokenUsed()).toBe('send-token');
        expect(mediaUploader).toHaveBeenCalled();
      });

      it('둘 다 토큰이 있으면 수신 채널 조회 값이 먼저다', async () => {
        credsResolver.mockResolvedValue({ whatsappCloud: { accessToken: 'send-token' } });
        await service.handleWhatsAppCloudWebhook(cloudPayload({ messages: [imageMessage] }));
        expect(tokenUsed()).toBe('channel-token');
      });

      it('발송용 resolver 가 실패해도 던지지 않고 토큰 없이 진행한다', async () => {
        resolver.mockResolvedValue(cloudChannel({ whatsappCloud: { phoneNumberId: 'PNID' } }));
        credsResolver.mockRejectedValue(new Error('vault down'));

        await expect(
          service.handleWhatsAppCloudWebhook(cloudPayload({ messages: [imageMessage] })),
        ).resolves.toBeUndefined();
        expect(tokenUsed()).toBeUndefined();
        expect(messageRepository.create).toHaveBeenCalled();
      });
    });

    it('패키지가 내려받고 호스트 훅이 올린 URL 로 저장한다', async () => {
      const download = jest
        .spyOn(cloudAdapter, 'downloadMedia')
        .mockResolvedValue({ data: Buffer.from([1, 2, 3]), mimeType: 'image/jpeg' });
      mediaUploader.mockResolvedValue({ url: 'https://storage.example/m/1.jpg', metadata: { storageKey: 'm/1.jpg' } });

      await service.handleWhatsAppCloudWebhook(cloudPayload({ messages: [imageMessage] }));

      expect(download).toHaveBeenCalledWith(
        { id: 'MEDIA1', mimeType: 'image/jpeg' },
        expect.objectContaining({ whatsappCloud: { phoneNumberId: 'PNID', accessToken: 'channel-token' } }),
      );
      expect(mediaUploader).toHaveBeenCalledWith(
        { data: Buffer.from([1, 2, 3]), mimeType: 'image/jpeg', contentType: 'image', channelMessageId: 'wamid.IMG' },
        expect.objectContaining({ channelConfigId: 7 }),
      );
      expect(messageRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          contentType: 'image',
          contentText: 'foto',
          contentMediaUrl: 'https://storage.example/m/1.jpg',
          metadata: expect.objectContaining({ mediaId: 'MEDIA1', storageKey: 'm/1.jpg' }),
        }),
      );
    });

    it('고객이 정한 파일명은 경로를 빼고 넘긴다', async () => {
      jest.spyOn(cloudAdapter, 'downloadMedia').mockResolvedValue({ data: Buffer.from([1]), mimeType: 'application/pdf' });
      mediaUploader.mockResolvedValue('https://storage.example/m/3.pdf');
      await service.handleWhatsAppCloudWebhook(
        cloudPayload({
          messages: [
            {
              from: CUSTOMER,
              id: 'wamid.DOC',
              timestamp: '1765332000',
              type: 'document',
              document: { id: 'D1', mime_type: 'application/pdf', filename: '../../etc/passwd' },
            },
          ],
        }),
      );
      expect(mediaUploader).toHaveBeenCalledWith(expect.objectContaining({ fileName: 'passwd' }), expect.anything());
    });

    it('훅이 문자열을 돌려줘도 된다', async () => {
      jest.spyOn(cloudAdapter, 'downloadMedia').mockResolvedValue({ data: Buffer.from([1]), mimeType: 'image/jpeg' });
      mediaUploader.mockResolvedValue('https://storage.example/m/2.jpg');
      await service.handleWhatsAppCloudWebhook(cloudPayload({ messages: [imageMessage] }));
      expect(messageRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({ contentMediaUrl: 'https://storage.example/m/2.jpg' }),
      );
    });

    it('다운로드가 실패해도 메시지는 저장한다(URL 없이 · mediaId 유지)', async () => {
      jest.spyOn(cloudAdapter, 'downloadMedia').mockResolvedValue(null);
      await service.handleWhatsAppCloudWebhook(cloudPayload({ messages: [imageMessage] }));
      expect(mediaUploader).not.toHaveBeenCalled();
      expect(messageRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          contentMediaUrl: null,
          metadata: expect.objectContaining({ mediaId: 'MEDIA1', mediaDownloadFailed: true }),
        }),
      );
    });

    it('업로드가 실패해도 메시지는 저장한다', async () => {
      jest.spyOn(cloudAdapter, 'downloadMedia').mockResolvedValue({ data: Buffer.from([1]), mimeType: 'image/jpeg' });
      mediaUploader.mockRejectedValue(new Error('S3 down'));
      await service.handleWhatsAppCloudWebhook(cloudPayload({ messages: [imageMessage] }));
      expect(messageRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          contentMediaUrl: null,
          metadata: expect.objectContaining({ mediaUploadFailed: true }),
        }),
      );
    });

    it('훅이 없으면 내려받지도 않고 mediaId 만 남긴다', async () => {
      build({ mediaUploader: undefined });
      const download = jest.spyOn(cloudAdapter, 'downloadMedia');
      await service.handleWhatsAppCloudWebhook(cloudPayload({ messages: [imageMessage] }));
      expect(download).not.toHaveBeenCalled();
      expect(messageRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({ contentMediaUrl: null, metadata: expect.objectContaining({ mediaId: 'MEDIA1' }) }),
      );
    });
  });

  describe('상태 콜백', () => {
    const statusPayload = (status: string, extra: Record<string, unknown> = {}) =>
      cloudPayload({ statuses: [{ id: 'wamid.OUT1', status, recipient_id: CUSTOMER, ...extra }] });

    it('공급사 경로와 무관하게 반영한다(메시지 id 로 찾으므로 중복이 없다)', async () => {
      resolver.mockResolvedValue(cloudChannel({ whatsappProvider: 'twilio' }));
      messageRepository.findByChannelMessageId.mockResolvedValue(messageOf({ status: 'sent' }));

      await service.handleWhatsAppCloudWebhook(statusPayload('delivered'));

      expect(messageService.updateStatus).toHaveBeenCalledWith('wamid.OUT1', 'delivered', undefined);
      expect(gateway.emitMessageStatusUpdate).toHaveBeenCalledWith(501, 'wamid.OUT1', 'delivered', undefined);
    });

    it('늦게 온 delivered 가 read 를 덮지 않는다', async () => {
      messageRepository.findByChannelMessageId.mockResolvedValue(messageOf({ status: 'read' }));
      await service.handleWhatsAppCloudWebhook(statusPayload('delivered'));
      expect(messageService.updateStatus).not.toHaveBeenCalled();
      expect(gateway.emitMessageStatusUpdate).not.toHaveBeenCalled();
    });

    it('실패 코드 · 메시지를 함께 넘긴다', async () => {
      messageRepository.findByChannelMessageId.mockResolvedValue(messageOf({ status: 'sent' }));
      await service.handleWhatsAppCloudWebhook(
        statusPayload('failed', { errors: [{ code: 131049, title: 'not delivered' }] }),
      );
      expect(messageService.updateStatus).toHaveBeenCalledWith('wamid.OUT1', 'failed', {
        errorCode: 131049,
        errorMessage: 'not delivered',
      });
    });

    it('조회가 실패해도 갱신은 한다 — 역행 판정 · 화면 알림만 건너뛴다', async () => {
      messageRepository.findByChannelMessageId.mockRejectedValue(new Error('db timeout'));
      await expect(service.handleWhatsAppCloudWebhook(statusPayload('delivered'))).resolves.toBeUndefined();
      expect(messageService.updateStatus).toHaveBeenCalledWith('wamid.OUT1', 'delivered', undefined);
      expect(gateway.emitMessageStatusUpdate).not.toHaveBeenCalled();
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('Status lookup failed'));
    });

    it('메시지를 못 찾아도 갱신은 시도한다(기존 동작)', async () => {
      messageRepository.findByChannelMessageId.mockResolvedValue(null);
      await service.handleWhatsAppCloudWebhook(statusPayload('read'));
      expect(messageService.updateStatus).toHaveBeenCalledWith('wamid.OUT1', 'read', undefined);
    });
  });

  describe('반응', () => {
    const reactionPayload = (emoji?: string) =>
      cloudPayload({
        messages: [
          {
            from: CUSTOMER,
            id: 'wamid.R',
            timestamp: '1765332000',
            type: 'reaction',
            reaction: { message_id: 'wamid.OUT1', ...(emoji !== undefined ? { emoji } : {}) },
          },
        ],
      });

    beforeEach(() => {
      conversationRepository.findByChannelConversationId.mockResolvedValue(conversation);
    });

    it('WhatsApp 은 한 사람이 반응을 하나만 — 새 반응이 앞의 것을 바꾼다', async () => {
      messageRepository.findByChannelMessageId.mockResolvedValue(
        messageOf({
          metadata: {
            reactions: [
              { emoji: '👍', reactedBy: CUSTOMER_ADDR },
              { emoji: '👍', reactedBy: 'whatsapp:+12025550199' },
            ],
          },
        }),
      );

      await service.handleWhatsAppCloudWebhook(reactionPayload('❤️'));

      expect(messageRepository.updateMetadata).toHaveBeenCalledWith(9001, {
        reactions: [
          { emoji: '👍', reactedBy: 'whatsapp:+12025550199' },
          { emoji: '❤️', reactedBy: CUSTOMER_ADDR },
        ],
      });
    });

    it('반응을 바꾸면 화면에 앞의 것은 unreact, 새것은 react 로 알린다', async () => {
      messageRepository.findByChannelMessageId.mockResolvedValue(
        messageOf({ metadata: { reactions: [{ emoji: '👍', reactedBy: CUSTOMER_ADDR }] } }),
      );

      await service.handleWhatsAppCloudWebhook(reactionPayload('❤️'));

      expect(gateway.emitMessageReaction.mock.calls).toEqual([
        [501, { messageId: 9001, emoji: '👍', action: 'unreact', reactedBy: CUSTOMER_ADDR }],
        [501, { messageId: 9001, emoji: '❤️', action: 'react', reactedBy: CUSTOMER_ADDR }],
      ]);
    });

    it('같은 반응이 다시 오면(재전송) 저장 · 알림 모두 하지 않는다', async () => {
      messageRepository.findByChannelMessageId.mockResolvedValue(
        messageOf({ metadata: { reactions: [{ emoji: '❤️', reactedBy: CUSTOMER_ADDR }] } }),
      );

      await service.handleWhatsAppCloudWebhook(reactionPayload('❤️'));

      expect(messageRepository.updateMetadata).not.toHaveBeenCalled();
      expect(gateway.emitMessageReaction).not.toHaveBeenCalled();
    });

    it('이모지 없는 반응 지우기는 지운 이모지를 unreact 로 알린다 — 빈 이모지는 보내지 않는다', async () => {
      messageRepository.findByChannelMessageId.mockResolvedValue(
        messageOf({ metadata: { reactions: [{ emoji: '❤️', reactedBy: CUSTOMER_ADDR }] } }),
      );

      await service.handleWhatsAppCloudWebhook(reactionPayload());

      expect(gateway.emitMessageReaction.mock.calls).toEqual([
        [501, { messageId: 9001, emoji: '❤️', action: 'unreact', reactedBy: CUSTOMER_ADDR }],
      ]);
    });

    it('지울 반응이 없으면 저장 · 알림 모두 하지 않는다', async () => {
      messageRepository.findByChannelMessageId.mockResolvedValue(messageOf({ metadata: { reactions: [] } }));
      await service.handleWhatsAppCloudWebhook(reactionPayload());
      expect(messageRepository.updateMetadata).not.toHaveBeenCalled();
      expect(gateway.emitMessageReaction).not.toHaveBeenCalled();
    });

    it('이모지 없는 반응 지우기는 그 사람의 반응만 지운다', async () => {
      messageRepository.findByChannelMessageId.mockResolvedValue(
        messageOf({
          metadata: {
            reactions: [
              { emoji: '❤️', reactedBy: CUSTOMER_ADDR },
              { emoji: '👍', reactedBy: 'whatsapp:+12025550199' },
            ],
          },
        }),
      );

      await service.handleWhatsAppCloudWebhook(reactionPayload());

      expect(messageRepository.updateMetadata).toHaveBeenCalledWith(9001, {
        reactions: [{ emoji: '👍', reactedBy: 'whatsapp:+12025550199' }],
      });
    });

    it('Instagram 은 지금처럼 여러 반응을 쌓는다', async () => {
      conversationRepository.findByChannelConversationId.mockResolvedValue({ ...conversation, channel: 'instagram' });
      messageRepository.findByChannelMessageId.mockResolvedValue(
        messageOf({ metadata: { reactions: [{ emoji: '👍', reactedBy: CUSTOMER_ADDR }] } }),
      );

      await service.handleWhatsAppCloudWebhook(reactionPayload('❤️'));

      expect(messageRepository.updateMetadata).toHaveBeenCalledWith(9001, {
        reactions: [
          { emoji: '👍', reactedBy: CUSTOMER_ADDR },
          { emoji: '❤️', reactedBy: CUSTOMER_ADDR },
        ],
      });
    });
  });

  describe('로그의 메시지 id (MD-772)', () => {
    /** 실물과 같은 모양 — base64 안에 CUSTOMER 번호가 들어 있다. */
    const WAMID = 'wamid.HQsxMjAyNTU1MDE0MhUCABEYEjNFQjBBMUIyQzNENEU1RjZBNwA=';
    const TAIL = 'NEU1RjZBNwA=';
    const lines = () => [logSpy, warnSpy, errorSpy].flatMap((spy) => spy.mock.calls.map((c) => c.map(String).join(' ')));
    let errorSpy: jest.SpyInstance;

    /** `marker` 로그가 실제로 찍혔고, 끝자리만 남았고, 어느 로그에도 전체 id 가 없다. */
    const expectTailOnly = (...markers: string[]) => {
      for (const marker of markers) {
        const line = lines().find((l) => l.includes(marker));
        expect(line).toBeDefined();
        expect(line).toContain(TAIL);
      }
      expect(lines().join('\n')).not.toContain(WAMID);
    };
    const inbound = () => cloudPayload({ messages: [textMessage(WAMID)] });
    const statusOf = (status: string) => cloudPayload({ statuses: [{ id: WAMID, status, recipient_id: CUSTOMER }] });

    beforeEach(() => {
      errorSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    });

    it('저장', async () => {
      await service.handleWhatsAppCloudWebhook(inbound());
      expect(messageRepository.create).toHaveBeenCalledWith(expect.objectContaining({ channelMessageId: WAMID }));
      expectTailOnly('Message saved');
    });

    it('이미 저장됨 · 동시 저장', async () => {
      messageRepository.findByChannelMessageId.mockResolvedValue(messageOf({ channelMessageId: WAMID }));
      await service.handleWhatsAppCloudWebhook(inbound());
      expectTailOnly('already exists');

      messageRepository.findByChannelMessageId.mockReset();
      messageRepository.findByChannelMessageId.mockResolvedValueOnce(null).mockResolvedValueOnce(messageOf());
      messageRepository.create.mockRejectedValueOnce(Object.assign(new Error('duplicate key'), { code: '23505' }));
      await service.handleWhatsAppCloudWebhook(inbound());
      expectTailOnly('saved concurrently');
    });

    it('다른 공급사 번호라 건너뜀', async () => {
      resolver.mockResolvedValue(cloudChannel({ whatsappProvider: 'twilio' }));
      await service.handleWhatsAppCloudWebhook(inbound());
      expectTailOnly('Skip meta_cloud inbound');
    });

    it('상태 갱신 · 알림 · 역행 · 조회 실패 — 저장 · 소켓에는 전체 id', async () => {
      messageRepository.findByChannelMessageId.mockResolvedValue(messageOf({ channelMessageId: WAMID, status: 'sent' }));
      await service.handleWhatsAppCloudWebhook(statusOf('delivered'));
      expect(messageService.updateStatus).toHaveBeenCalledWith(WAMID, 'delivered', undefined);
      expect(gateway.emitMessageStatusUpdate).toHaveBeenCalledWith(501, WAMID, 'delivered', undefined);

      messageRepository.findByChannelMessageId.mockResolvedValue(messageOf({ channelMessageId: WAMID, status: 'read' }));
      await service.handleWhatsAppCloudWebhook(statusOf('delivered'));

      messageRepository.findByChannelMessageId.mockRejectedValue(new Error('db timeout'));
      await service.handleWhatsAppCloudWebhook(statusOf('delivered'));

      expectTailOnly('Message status updated', 'Broadcast message status', 'Skip out-of-order', 'Status lookup failed');
    });

    it('실패 상태 — 공급사 오류 문구의 번호는 가리고 코드는 남긴다. 저장 · 소켓에는 문구 그대로', async () => {
      messageRepository.findByChannelMessageId.mockResolvedValue(messageOf({ channelMessageId: WAMID, status: 'sent' }));
      const errors = [{ code: 131026, title: `Undeliverable to +${CUSTOMER}` }];
      await service.handleWhatsAppCloudWebhook(cloudPayload({ statuses: [{ id: WAMID, status: 'failed', recipient_id: CUSTOMER, errors }] }));

      expect(messageService.updateStatus).toHaveBeenCalledWith(WAMID, 'failed', { errorCode: 131026, errorMessage: `Undeliverable to +${CUSTOMER}` });
      expectTailOnly('Message status updated');
      expect(lines().join('\n')).toContain('(error: 131026 - Undeliverable to +*******0142)');
      expect(lines().join('\n')).not.toContain(CUSTOMER);
    });

    it('반응 대상을 못 찾음', async () => {
      conversationRepository.findByChannelConversationId.mockResolvedValue(conversation);
      await service.handleWhatsAppCloudWebhook(
        cloudPayload({
          messages: [
            { from: CUSTOMER, id: 'wamid.R', timestamp: '1765332000', type: 'reaction', reaction: { message_id: WAMID, emoji: '👍' } },
          ],
        }),
      );
      expectTailOnly('Reaction target message not found');
    });

    it('수신 훅 실패 → 재전송 → 대화를 못 찾음', async () => {
      const onInboundMessage = jest.fn().mockRejectedValue(new Error('hook down'));
      build({ onInboundMessage });
      await expect(service.handleWhatsAppCloudWebhook(inbound())).rejects.toThrow('hook down');

      const pending = messageRepository.create.mock.calls[0][0] as Partial<IMessage>;
      messageRepository.findByChannelMessageId.mockResolvedValue(messageOf({ ...pending, direction: 'inbound' }));
      conversationRepository.findOne.mockResolvedValueOnce(conversation).mockResolvedValueOnce(null);
      await expect(service.handleWhatsAppCloudWebhook(inbound())).rejects.toThrow('hook down');
      await service.handleWhatsAppCloudWebhook(inbound());

      expectTailOnly('Inbound hook failed', 'Retrying inbound hook', 'Inbound hook retry skipped');
    });

    it('상태 훅 실패', async () => {
      build({ onMessageStatus: jest.fn().mockRejectedValue(new Error('hook down')) });
      await expect(service.handleWhatsAppCloudWebhook(statusOf('failed'))).rejects.toThrow('hook down');
      expectTailOnly('Status hook failed');
    });
  });
});

describe('isStatusRegression', () => {
  it.each([
    ['read', 'delivered', true],
    ['read', 'sent', true],
    ['delivered', 'sent', true],
    ['read', 'failed', true],
    ['failed', 'sent', true],
    ['failed', 'pending', true],
  ] as const)('%s → %s 는 역행', (current, next, expected) => {
    expect(isStatusRegression(current, next)).toBe(expected);
  });

  it.each([
    ['sent', 'delivered'],
    ['delivered', 'read'],
    ['sent', 'failed'],
    ['delivered', 'failed'],
    ['failed', 'delivered'],
    ['failed', 'read'],
    ['read', 'read'],
    ['failed', 'failed'],
    ['pending', 'sent'],
  ] as const)('%s → %s 는 받는다', (current, next) => {
    expect(isStatusRegression(current, next)).toBe(false);
  });

  it('현재 상태가 없거나 모르는 값이면 막지 않는다', () => {
    expect(isStatusRegression(null, 'sent')).toBe(false);
    expect(isStatusRegression(undefined, 'delivered')).toBe(false);
    expect(isStatusRegression('undelivered', 'sent')).toBe(false);
  });
});

describe('safeFileName', () => {
  it('경로 구분자 앞을 버리고 이름만', () => {
    expect(safeFileName('../../etc/passwd')).toBe('passwd');
    expect(safeFileName('C:\\Users\\a\\hasil.pdf')).toBe('hasil.pdf');
  });

  it('제어문자 · 앞의 점을 뺀다', () => {
    expect(safeFileName('a\nb\u0000c.pdf')).toBe('abc.pdf');
    expect(safeFileName('..hidden')).toBe('hidden');
  });

  it('200자까지 · 비면 undefined', () => {
    expect(safeFileName('a'.repeat(300))).toHaveLength(200);
    expect(safeFileName('')).toBeUndefined();
    expect(safeFileName(undefined)).toBeUndefined();
    expect(safeFileName('../')).toBeUndefined();
    expect(safeFileName('...')).toBeUndefined();
  });

  it('유니코드 이름은 그대로', () => {
    expect(safeFileName('검사 결과 🧾.pdf')).toBe('검사 결과 🧾.pdf');
  });
});

describe('WebhookService — Twilio 상태 콜백 역행 차단 (실제 어댑터 매핑)', () => {
  const statusCallback = (smsStatus: string) => ({
    SmsStatus: smsStatus,
    MessageSid: 'SM0001',
    From: `whatsapp:+${CUSTOMER}`,
    To: `whatsapp:+${BUSINESS}`,
  });
  let service: WebhookService;

  beforeEach(() => {
    jest.resetAllMocks();
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    service = new WebhookService(
      {} as OmnichannelModuleOptions,
      conversationRepository,
      messageRepository,
      undefined,
      new WhatsAppAdapter({} as OmnichannelModuleOptions),
      {} as unknown as InstagramAdapter,
      gateway as unknown as OmnichannelGateway,
      {} as unknown as ConversationService,
      messageService as unknown as MessageService,
    );
  });

  afterEach(() => jest.restoreAllMocks());

  it.each([
    ['delivered', 'queued', false],
    ['delivered', 'sent', false],
    ['read', 'undelivered', false],
    ['failed', 'sending', false],
    ['sent', 'undelivered', true],
    ['sent', 'delivered', true],
    ['delivered', 'read', true],
    ['pending', 'queued', true],
  ])('현재 %s 에 Twilio %s 콜백 → 갱신 %s', async (current, smsStatus, expected) => {
    messageRepository.findByChannelMessageId.mockResolvedValue(
      messageOf({ channelMessageId: 'SM0001', status: current as IMessage['status'] }),
    );

    await service.handleTwilioWebhook(statusCallback(smsStatus));

    if (expected) {
      expect(messageService.updateStatus).toHaveBeenCalledWith('SM0001', expect.any(String), undefined);
    } else {
      expect(messageService.updateStatus).not.toHaveBeenCalled();
    }
  });
});
