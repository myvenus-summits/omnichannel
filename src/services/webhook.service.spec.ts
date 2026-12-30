import { WebhookService } from './webhook.service';
import { WhatsAppAdapter } from '../adapters/whatsapp.adapter';
import { InstagramAdapter } from '../adapters/instagram.adapter';
import { OmnichannelGateway } from '../gateways/omnichannel.gateway';
import { ConversationService } from './conversation.service';
import { MessageService } from './message.service';
import type { OmnichannelModuleOptions, IConversationRepository, IMessageRepository, IConversation, IMessage, ResolvedChannelConfig } from '../interfaces';

// Mock repositories (implementing interfaces)
const mockConversationRepository: jest.Mocked<IConversationRepository> = {
  findAll: jest.fn(),
  findOne: jest.fn(),
  findByChannelConversationId: jest.fn(),
  create: jest.fn(),
  update: jest.fn(),
  assignIfUnassigned: jest.fn(),
  incrementUnreadCount: jest.fn(),
  updateLastMessage: jest.fn(),
};

const mockMessageRepository: jest.Mocked<IMessageRepository> = {
  findByConversation: jest.fn(),
  findOne: jest.fn(),
  findByChannelMessageId: jest.fn(),
  create: jest.fn(),
  updateStatus: jest.fn(),
};

// Mock adapters
const mockWhatsAppAdapter = {
  parseWebhookPayload: jest.fn(),
  channel: 'whatsapp' as const,
};

const mockInstagramAdapter = {
  parseWebhookPayload: jest.fn(),
  channel: 'instagram' as const,
  // 서비스는 한 요청의 이벤트를 전부 받는다(AXRND-188 3차 ③) — 이 스펙은 이벤트 하나짜리 요청만 본다.
  parseWebhookEvents: jest.fn((payload: unknown) => {
    const event = mockInstagramAdapter.parseWebhookPayload(payload);
    return { events: event ? [{ event, occurredAt: null, source: payload }] : [] };
  }),
};

// Mock gateway
const mockGateway = {
  emitNewMessage: jest.fn(),
  emitConversationUpdate: jest.fn(),
};

// Mock services
const mockConversationService = {
  findByChannelConversationId: jest.fn(),
  create: jest.fn(),
};

const mockMessageService = {
  updateStatus: jest.fn(),
};

describe('WebhookService', () => {
  let service: WebhookService;
  const mockOptions: OmnichannelModuleOptions = {
    appUrl: 'https://api.example.com',
    twilio: {
      accountSid: 'AC123',
      authToken: 'auth-token',
      conversationsServiceSid: 'IS123',
      whatsappNumber: '+1234567890',
    },
    meta: {
      appId: 'app123',
      appSecret: 'secret',
      accessToken: 'token',
      webhookVerifyToken: 'verify_token_123',
    },
  };

  beforeEach(() => {
    jest.clearAllMocks();
    service = new WebhookService(
      mockOptions,
      mockConversationRepository,
      mockMessageRepository,
      undefined, // contactChannelRepository (optional)
      mockWhatsAppAdapter as unknown as WhatsAppAdapter,
      mockInstagramAdapter as unknown as InstagramAdapter,
      mockGateway as unknown as OmnichannelGateway,
      mockConversationService as unknown as ConversationService,
      mockMessageService as unknown as MessageService,
    );
  });

  describe('handleTwilioWebhook', () => {
    it('should process a valid Twilio message event', async () => {
      const mockEvent = {
        type: 'message' as const,
        channelConversationId: 'CH123',
        contactIdentifier: '+821012345678',
        message: {
          channelMessageId: 'IM123',
          direction: 'inbound' as const,
          senderName: 'Customer',
          contentType: 'text' as const,
          contentText: 'Hello',
          timestamp: new Date(),
        },
      };

      mockWhatsAppAdapter.parseWebhookPayload.mockReturnValue(mockEvent);

      const mockConversation: IConversation = {
        id: 1,
        channel: 'whatsapp',
        channelConversationId: 'CH123',
        contactIdentifier: '+821012345678',
        contactName: null,
        status: 'open',
        tags: [],
        assignedUserId: null,
        unreadCount: 0,
        lastMessageAt: null,
        lastMessagePreview: null,
        metadata: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      const mockUpdatedConversation: IConversation = { ...mockConversation, unreadCount: 1 };
      const mockMessage: IMessage = {
        id: 1,
        conversationId: 1,
        channelMessageId: 'IM123',
        direction: 'inbound',
        senderName: 'Customer',
        senderUserId: null,
        contentType: 'text',
        contentText: 'Hello',
        contentMediaUrl: null,
        status: 'delivered',
        metadata: null,
        createdAt: new Date(),
      };

      mockConversationRepository.findByChannelConversationId.mockResolvedValue(null);
      mockConversationRepository.create.mockResolvedValue(mockConversation);
      mockConversationRepository.update.mockResolvedValue(mockUpdatedConversation);
      mockMessageRepository.findByChannelMessageId.mockResolvedValue(null);
      mockMessageRepository.create.mockResolvedValue(mockMessage);

      await service.handleTwilioWebhook({ EventType: 'onMessageAdded' });

      expect(mockWhatsAppAdapter.parseWebhookPayload).toHaveBeenCalled();
      expect(mockConversationRepository.create).toHaveBeenCalled();
      expect(mockMessageRepository.create).toHaveBeenCalled();
      expect(mockGateway.emitNewMessage).toHaveBeenCalled();
      expect(mockGateway.emitConversationUpdate).toHaveBeenCalled();
    });

    it('should pass inbound message metadata (quick-reply button id) through to the repository', async () => {
      // Guards the button-routing contract: the buttonPayload the adapter captures
      // must survive the webhook -> messageRepository.create hop unchanged, since
      // downstream routing keys on it. A future refactor dropping metadata here
      // would otherwise pass every other test silently.
      const mockEvent = {
        type: 'message' as const,
        channelConversationId: 'CH123',
        contactIdentifier: '+821012345678',
        message: {
          channelMessageId: 'IM_BTN',
          direction: 'inbound' as const,
          senderName: 'Customer',
          contentType: 'text' as const,
          contentText: 'Sudah ada planning',
          timestamp: new Date(),
          metadata: {
            buttonPayload: 'stage_planning',
            buttonText: 'Sudah ada planning',
          },
        },
      };

      mockWhatsAppAdapter.parseWebhookPayload.mockReturnValue(mockEvent);

      const mockConversation: IConversation = {
        id: 1,
        channel: 'whatsapp',
        channelConversationId: 'CH123',
        contactIdentifier: '+821012345678',
        contactName: null,
        status: 'open',
        tags: [],
        assignedUserId: null,
        unreadCount: 0,
        lastMessageAt: null,
        lastMessagePreview: null,
        metadata: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      const mockMessage: IMessage = {
        id: 1,
        conversationId: 1,
        channelMessageId: 'IM_BTN',
        direction: 'inbound',
        senderName: 'Customer',
        senderUserId: null,
        contentType: 'text',
        contentText: 'Sudah ada planning',
        contentMediaUrl: null,
        status: 'delivered',
        metadata: { buttonPayload: 'stage_planning', buttonText: 'Sudah ada planning' },
        createdAt: new Date(),
      };

      mockConversationRepository.findByChannelConversationId.mockResolvedValue(null);
      mockConversationRepository.create.mockResolvedValue(mockConversation);
      mockConversationRepository.update.mockResolvedValue({ ...mockConversation, unreadCount: 1 });
      mockMessageRepository.findByChannelMessageId.mockResolvedValue(null);
      mockMessageRepository.create.mockResolvedValue(mockMessage);

      await service.handleTwilioWebhook({ EventType: 'onMessageAdded' });

      expect(mockMessageRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          metadata: expect.objectContaining({ buttonPayload: 'stage_planning' }),
        }),
      );
    });

    it('should handle existing conversation', async () => {
      const mockEvent = {
        type: 'message' as const,
        channelConversationId: 'CH123',
        contactIdentifier: '+821012345678',
        message: {
          channelMessageId: 'IM456',
          direction: 'inbound' as const,
          senderName: 'Customer',
          contentType: 'text' as const,
          contentText: 'Follow up',
          timestamp: new Date(),
        },
      };

      mockWhatsAppAdapter.parseWebhookPayload.mockReturnValue(mockEvent);

      const existingConversation: IConversation = {
        id: 1,
        channel: 'whatsapp',
        channelConversationId: 'CH123',
        contactIdentifier: '+821012345678',
        contactName: null,
        status: 'open',
        tags: [],
        assignedUserId: null,
        unreadCount: 5,
        lastMessageAt: null,
        lastMessagePreview: null,
        metadata: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      const mockMessage: IMessage = {
        id: 2,
        conversationId: 1,
        channelMessageId: 'IM456',
        direction: 'inbound',
        senderName: 'Customer',
        senderUserId: null,
        contentType: 'text',
        contentText: 'Follow up',
        contentMediaUrl: null,
        status: 'delivered',
        metadata: null,
        createdAt: new Date(),
      };

      mockConversationRepository.findByChannelConversationId.mockResolvedValue(existingConversation);
      mockConversationRepository.update.mockResolvedValue({ ...existingConversation, unreadCount: 6 });
      mockMessageRepository.findByChannelMessageId.mockResolvedValue(null);
      mockMessageRepository.create.mockResolvedValue(mockMessage);

      await service.handleTwilioWebhook({ EventType: 'onMessageAdded' });

      expect(mockConversationRepository.create).not.toHaveBeenCalled();
      expect(mockConversationRepository.update).toHaveBeenCalledWith(
        1,
        expect.objectContaining({
          unreadCount: 6,
        }),
      );
    });

    describe('conversation referral (MD-775)', () => {
      const AD_REFERRAL = { ctwaClid: 'ARclid', sourceId: '1202', sourceType: 'ad', numMedia: '0' };

      const runInbound = async (
        existingMetadata: Record<string, unknown> | null,
        messageMetadata: Record<string, unknown> | undefined,
      ) => {
        mockWhatsAppAdapter.parseWebhookPayload.mockReturnValue({
          type: 'message' as const,
          channelConversationId: 'CH123',
          contactIdentifier: '+821012345678',
          message: {
            channelMessageId: 'IM789',
            direction: 'inbound' as const,
            senderName: 'Customer',
            contentType: 'text' as const,
            contentText: 'Saya lihat iklan',
            timestamp: new Date(),
            metadata: messageMetadata,
          },
        });
        const existing: IConversation = {
          id: 7,
          channel: 'whatsapp',
          channelConversationId: 'CH123',
          contactIdentifier: '+821012345678',
          contactName: 'Customer',
          status: 'open',
          tags: [],
          assignedUserId: null,
          unreadCount: 0,
          lastMessageAt: null,
          lastMessagePreview: null,
          metadata: existingMetadata,
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        mockConversationRepository.findByChannelConversationId.mockResolvedValue(existing);
        mockConversationRepository.update.mockResolvedValue({ ...existing, unreadCount: 1 });
        mockMessageRepository.findByChannelMessageId.mockResolvedValue(null);
        mockMessageRepository.create.mockResolvedValue({
          id: 9,
          conversationId: 7,
          channelMessageId: 'IM789',
          direction: 'inbound',
          senderName: 'Customer',
          senderUserId: null,
          contentType: 'text',
          contentText: 'Saya lihat iklan',
          contentMediaUrl: null,
          status: 'delivered',
          metadata: messageMetadata ?? null,
          createdAt: new Date(),
        });

        await service.handleTwilioWebhook({ EventType: 'onMessageAdded' });
        return mockConversationRepository.update.mock.calls.find(([id]) => id === 7)?.[1];
      };

      it('replaces a numMedia-only conversation referral with a later ad referral, keeping other metadata', async () => {
        const update = await runInbound(
          { referral: { numMedia: '0' }, keep: 'me' },
          { referral: AD_REFERRAL },
        );

        expect(update?.metadata).toEqual({ referral: AD_REFERRAL, keep: 'me' });
      });

      it('keeps the first ad referral when a later ad referral arrives', async () => {
        const first = { ctwaClid: 'ARfirst', sourceId: '1111', sourceType: 'ad' };
        const update = await runInbound({ referral: first }, { referral: AD_REFERRAL });

        expect(update).toBeDefined();
        expect(update).not.toHaveProperty('metadata');
      });

      it('does not write a numMedia-only message referral onto an empty conversation', async () => {
        const update = await runInbound(null, { referral: { numMedia: '0' } });

        expect(update).toBeDefined();
        expect(update).not.toHaveProperty('metadata');
      });

      it('does not touch conversation metadata for a message without referral', async () => {
        const update = await runInbound({ referral: { numMedia: '0' } }, { waId: '821012345678' });

        expect(update).toBeDefined();
        expect(update).not.toHaveProperty('metadata');
      });
    });

    it('should not increment unread count for outbound messages', async () => {
      const mockEvent = {
        type: 'message' as const,
        channelConversationId: 'CH123',
        contactIdentifier: '+821012345678',
        message: {
          channelMessageId: 'IM789',
          direction: 'outbound' as const,
          senderName: 'Agent',
          contentType: 'text' as const,
          contentText: 'Reply',
          timestamp: new Date(),
        },
      };

      mockWhatsAppAdapter.parseWebhookPayload.mockReturnValue(mockEvent);

      const existingConversation: IConversation = {
        id: 1,
        channel: 'whatsapp',
        channelConversationId: 'CH123',
        contactIdentifier: '+821012345678',
        contactName: null,
        status: 'open',
        tags: [],
        assignedUserId: null,
        unreadCount: 3,
        lastMessageAt: null,
        lastMessagePreview: null,
        metadata: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      const mockMessage: IMessage = {
        id: 3,
        conversationId: 1,
        channelMessageId: 'IM789',
        direction: 'outbound',
        senderName: 'Agent',
        senderUserId: null,
        contentType: 'text',
        contentText: 'Reply',
        contentMediaUrl: null,
        status: 'sent',
        metadata: null,
        createdAt: new Date(),
      };

      mockConversationRepository.findByChannelConversationId.mockResolvedValue(existingConversation);
      mockConversationRepository.update.mockResolvedValue(existingConversation);
      mockMessageRepository.findByChannelMessageId.mockResolvedValue(null);
      mockMessageRepository.create.mockResolvedValue(mockMessage);

      await service.handleTwilioWebhook({ EventType: 'onMessageAdded' });

      expect(mockConversationRepository.update).toHaveBeenCalledWith(
        1,
        expect.objectContaining({
          unreadCount: 3, // Should not increment
        }),
      );
    });

    it('should skip invalid payloads', async () => {
      mockWhatsAppAdapter.parseWebhookPayload.mockReturnValue(null);

      await service.handleTwilioWebhook({});

      expect(mockConversationRepository.findByChannelConversationId).not.toHaveBeenCalled();
    });

    it('should handle status update events', async () => {
      const mockEvent = {
        type: 'status_update' as const,
        channelConversationId: 'CH123',
        contactIdentifier: '+821012345678',
        status: {
          messageId: 'IM123',
          status: 'delivered' as const,
        },
      };

      mockWhatsAppAdapter.parseWebhookPayload.mockReturnValue(mockEvent);

      await service.handleTwilioWebhook({ EventType: 'onDeliveryUpdated' });

      expect(mockMessageService.updateStatus).toHaveBeenCalledWith(
        'IM123',
        'delivered',
        undefined,
      );
    });

    it('should handle conversation_created events', async () => {
      const mockEvent = {
        type: 'conversation_created' as const,
        channelConversationId: 'CH_NEW_123',
        contactIdentifier: '',
      };

      mockWhatsAppAdapter.parseWebhookPayload.mockReturnValue(mockEvent);
      mockConversationService.findByChannelConversationId.mockResolvedValue(null);

      await service.handleTwilioWebhook({ EventType: 'onConversationAdded' });

      expect(mockConversationService.create).toHaveBeenCalledWith(
        expect.objectContaining({
          channel: 'whatsapp',
          channelConversationId: 'CH_NEW_123',
          status: 'open',
        }),
      );
    });

    it('should not create duplicate conversation', async () => {
      const mockEvent = {
        type: 'conversation_created' as const,
        channelConversationId: 'CH_EXISTING',
        contactIdentifier: '',
      };

      mockWhatsAppAdapter.parseWebhookPayload.mockReturnValue(mockEvent);
      mockConversationService.findByChannelConversationId.mockResolvedValue({ id: 1 });

      await service.handleTwilioWebhook({ EventType: 'onConversationAdded' });

      expect(mockConversationService.create).not.toHaveBeenCalled();
    });
  });

  describe('handleMetaWebhook', () => {
    it('should route Instagram webhooks correctly', async () => {
      const mockEvent = {
        type: 'message' as const,
        channelConversationId: 'instagram_123_456',
        contactIdentifier: 'user123',
        message: {
          channelMessageId: 'm_ABC123',
          direction: 'inbound' as const,
          senderName: 'user123',
          contentType: 'text' as const,
          contentText: 'Hi from Instagram',
          timestamp: new Date(),
        },
      };

      mockInstagramAdapter.parseWebhookPayload.mockReturnValue(mockEvent);

      const mockConversation: IConversation = {
        id: 1,
        channel: 'instagram',
        channelConversationId: 'instagram_123_456',
        contactIdentifier: 'user123',
        contactName: 'user123',
        status: 'open',
        tags: [],
        assignedUserId: null,
        unreadCount: 0,
        lastMessageAt: null,
        lastMessagePreview: null,
        metadata: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      const mockMessage: IMessage = {
        id: 1,
        conversationId: 1,
        channelMessageId: 'm_ABC123',
        direction: 'inbound',
        senderName: 'user123',
        senderUserId: null,
        contentType: 'text',
        contentText: 'Hi from Instagram',
        contentMediaUrl: null,
        status: 'delivered',
        metadata: null,
        createdAt: new Date(),
      };

      mockConversationRepository.findByChannelConversationId.mockResolvedValue(null);
      mockConversationRepository.create.mockResolvedValue(mockConversation);
      mockConversationRepository.update.mockResolvedValue({ ...mockConversation, unreadCount: 1 });
      mockMessageRepository.findByChannelMessageId.mockResolvedValue(null);
      mockMessageRepository.create.mockResolvedValue(mockMessage);

      await service.handleMetaWebhook({ object: 'instagram', entry: [] });

      expect(mockInstagramAdapter.parseWebhookPayload).toHaveBeenCalled();
    });

    it('should skip unsupported Meta webhook types', async () => {
      await service.handleMetaWebhook({ object: 'page', entry: [] });

      expect(mockInstagramAdapter.parseWebhookPayload).not.toHaveBeenCalled();
    });
  });

  describe('만료된 채널로 받은 Instagram 메시지 (MW-401) — 실제 어댑터', () => {
    const realFetch = global.fetch;
    const mockFetch = jest.fn();
    const FROM = '99000000000001';

    const receive = async (expiresAt: Date | null) => {
      const conversation = {
        id: 7, channel: 'instagram', channelConversationId: FROM, contactIdentifier: FROM, contactName: null,
        status: 'open', tags: [], assignedUserId: null, unreadCount: 0, lastMessageAt: null, lastMessagePreview: null,
        metadata: null, createdAt: new Date(), updatedAt: new Date(),
      } as IConversation;
      mockConversationRepository.findByChannelConversationId.mockResolvedValue(null);
      mockConversationRepository.create.mockResolvedValue(conversation);
      mockConversationRepository.update.mockImplementation(async (_id, data) => ({ ...conversation, ...data }) as IConversation);
      mockMessageRepository.findByChannelMessageId.mockResolvedValue(null);
      mockMessageRepository.create.mockResolvedValue({ id: 70, conversationId: 7, direction: 'inbound' } as IMessage);
      const svc = new WebhookService(
        {
          ...mockOptions,
          webhookChannelResolver: async () => ({ channelConfigId: 30, clinicId: 12 }),
          channelCredentialsResolver: async () => ({
            meta: { appId: '', appSecret: '', webhookVerifyToken: '', accessToken: 'channel-token', accessTokenExpiresAt: expiresAt },
          }),
        },
        mockConversationRepository,
        mockMessageRepository,
        undefined,
        mockWhatsAppAdapter as unknown as WhatsAppAdapter,
        new InstagramAdapter(mockOptions),
        mockGateway as unknown as OmnichannelGateway,
        mockConversationService as unknown as ConversationService,
        mockMessageService as unknown as MessageService,
      );
      await svc.handleMetaWebhook({
        object: 'instagram',
        entry: [{ id: '17841000000001', messaging: [{ sender: { id: FROM }, recipient: { id: '17841000000001' }, timestamp: 1_767_000_000_000, message: { mid: 'm_qa', text: 'hai' } }] }],
      });
    };

    beforeEach(() => {
      mockFetch.mockReset().mockResolvedValue({ ok: true, json: async () => ({ id: FROM, username: 'qa' }) });
      global.fetch = mockFetch as unknown as typeof fetch;
    });
    afterEach(() => {
      global.fetch = realFetch;
    });

    it('이름은 묻지 않고, 메시지 저장과 실시간 알림은 그대로 한다', async () => {
      await receive(new Date(Date.now() - 1000));

      expect(mockFetch).not.toHaveBeenCalled();
      expect(mockMessageRepository.create).toHaveBeenCalledTimes(1);
      expect(mockGateway.emitNewMessage).toHaveBeenCalledTimes(1);
      expect(mockGateway.emitConversationUpdate).toHaveBeenCalledWith(expect.objectContaining({ contactName: null }));
    });

    it('양성 대조 — 만료 전이면 이름을 채워 알린다', async () => {
      await receive(new Date(Date.now() + 60_000));

      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(mockGateway.emitConversationUpdate).toHaveBeenCalledWith(expect.objectContaining({ contactName: '@qa' }));
    });
  });

  describe('handleInstagramWebhook', () => {
    it('should process Instagram webhook directly', async () => {
      const mockEvent = {
        type: 'message' as const,
        channelConversationId: 'instagram_123_456',
        contactIdentifier: 'user123',
        message: {
          channelMessageId: 'm_DIRECT123',
          direction: 'inbound' as const,
          senderName: 'user123',
          contentType: 'text' as const,
          contentText: 'Direct Instagram message',
          timestamp: new Date(),
        },
      };

      mockInstagramAdapter.parseWebhookPayload.mockReturnValue(mockEvent);

      const mockConversation: IConversation = {
        id: 2,
        channel: 'instagram',
        channelConversationId: 'instagram_123_456',
        contactIdentifier: 'user123',
        contactName: 'user123',
        status: 'open',
        tags: [],
        assignedUserId: null,
        unreadCount: 1,
        lastMessageAt: null,
        lastMessagePreview: null,
        metadata: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      const mockMessage: IMessage = {
        id: 2,
        conversationId: 2,
        channelMessageId: 'm_DIRECT123',
        direction: 'inbound',
        senderName: 'user123',
        senderUserId: null,
        contentType: 'text',
        contentText: 'Direct Instagram message',
        contentMediaUrl: null,
        status: 'delivered',
        metadata: null,
        createdAt: new Date(),
      };

      mockConversationRepository.findByChannelConversationId.mockResolvedValue(mockConversation);
      mockConversationRepository.update.mockResolvedValue({ ...mockConversation, unreadCount: 2 });
      mockMessageRepository.findByChannelMessageId.mockResolvedValue(null);
      mockMessageRepository.create.mockResolvedValue(mockMessage);

      await service.handleInstagramWebhook({
        object: 'instagram',
        entry: [{ id: 'PAGE123', time: Date.now(), messaging: [] }],
      });

      expect(mockInstagramAdapter.parseWebhookPayload).toHaveBeenCalled();
    });

    it('should skip if payload cannot be parsed', async () => {
      mockInstagramAdapter.parseWebhookPayload.mockReturnValue(null);

      await service.handleInstagramWebhook({
        object: 'instagram',
        entry: [],
      });

      expect(mockConversationRepository.findByChannelConversationId).not.toHaveBeenCalled();
    });
  });

  describe('verifyMetaWebhook', () => {
    it('should return challenge for valid token', () => {
      const result = service.verifyMetaWebhook('verify_token_123', 'challenge_abc');

      expect(result).toBe('challenge_abc');
    });

    it('should return null for invalid token', () => {
      const result = service.verifyMetaWebhook('wrong_token', 'challenge_abc');

      expect(result).toBeNull();
    });
  });

  describe('multi-clinic conversation isolation', () => {
    const phoneNumber = 'whatsapp:+821099998888';
    const channelConversationId = phoneNumber;

    const makeMessageEvent = () => ({
      type: 'message' as const,
      channelConversationId,
      contactIdentifier: '+821099998888',
      message: {
        channelMessageId: `IM_${Date.now()}`,
        direction: 'inbound' as const,
        senderName: 'Customer',
        contentType: 'text' as const,
        contentText: 'Hello',
        timestamp: new Date(),
      },
    });

    const makeConversation = (overrides: Partial<IConversation>): IConversation => ({
      id: 1,
      channel: 'whatsapp',
      channelConversationId,
      contactIdentifier: '+821099998888',
      contactName: null,
      status: 'open',
      tags: [],
      assignedUserId: null,
      unreadCount: 0,
      lastMessageAt: null,
      lastMessagePreview: null,
      metadata: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      ...overrides,
    });

    const makeMessage = (conversationId: number): IMessage => ({
      id: 1,
      conversationId,
      channelMessageId: `IM_${Date.now()}`,
      direction: 'inbound',
      senderName: 'Customer',
      senderUserId: null,
      contentType: 'text',
      contentText: 'Hello',
      contentMediaUrl: null,
      status: 'delivered',
      metadata: null,
      createdAt: new Date(),
    });

    it('should create a new conversation when same phone exists in a different clinic', async () => {
      // Clinic A의 대화가 이미 존재하는 상태에서 Clinic B로 메시지가 올 때
      const clinicAConversation = makeConversation({
        id: 10,
        clinicId: 1,
        channelConfigId: 100, // Clinic A의 channelConfig
      });

      const clinicBConfig: ResolvedChannelConfig = {
        clinicId: 2,
        channelConfigId: 200, // Clinic B
      };

      const event = makeMessageEvent();
      mockWhatsAppAdapter.parseWebhookPayload.mockReturnValue(event);
      mockMessageRepository.findByChannelMessageId.mockResolvedValue(null);

      // 1차 조회 (channelConfigId=200): 없음
      // 2차 조회 (channelConfigId 없이): Clinic A 대화 반환 (channelConfigId=100 있음 → 무시)
      mockConversationRepository.findByChannelConversationId
        .mockResolvedValueOnce(null)       // 1차: channelConfigId=200으로 조회 → 없음
        .mockResolvedValueOnce(clinicAConversation); // 2차: channelConfigId 없이 → Clinic A 반환

      const newClinicBConversation = makeConversation({
        id: 20,
        clinicId: 2,
        channelConfigId: 200,
      });
      mockConversationRepository.create.mockResolvedValue(newClinicBConversation);
      mockConversationRepository.update.mockResolvedValue({ ...newClinicBConversation, unreadCount: 1 });
      mockMessageRepository.create.mockResolvedValue(makeMessage(20));

      await service.handleTwilioWebhook({}, clinicBConfig);

      // Clinic A 대화가 channelConfigId를 가지고 있으므로, 새 대화를 생성해야 함
      expect(mockConversationRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          channelConfigId: 200,
          clinicId: 2,
        }),
      );
    });

    it('should backfill legacy conversation without channelConfigId', async () => {
      // channelConfigId가 없는 레거시 대화 → backfill 되어야 함
      const legacyConversation = makeConversation({
        id: 30,
        clinicId: undefined,
        channelConfigId: undefined, // 레거시: channelConfigId 없음
      });

      const resolvedConfig: ResolvedChannelConfig = {
        clinicId: 1,
        channelConfigId: 100,
      };

      const event = makeMessageEvent();
      mockWhatsAppAdapter.parseWebhookPayload.mockReturnValue(event);
      mockMessageRepository.findByChannelMessageId.mockResolvedValue(null);

      // 1차: channelConfigId=100으로 조회 → 없음
      // 2차: channelConfigId 없이 → 레거시 대화 반환 (channelConfigId=undefined → 사용 가능)
      mockConversationRepository.findByChannelConversationId
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(legacyConversation);

      mockConversationRepository.update.mockResolvedValue({
        ...legacyConversation,
        channelConfigId: 100,
        clinicId: 1,
        unreadCount: 1,
      });
      mockMessageRepository.create.mockResolvedValue(makeMessage(30));

      await service.handleTwilioWebhook({}, resolvedConfig);

      // 새 대화를 생성하지 않고 기존 레거시 대화를 backfill
      expect(mockConversationRepository.create).not.toHaveBeenCalled();
      expect(mockConversationRepository.update).toHaveBeenCalledWith(
        30,
        expect.objectContaining({
          channelConfigId: 100,
          clinicId: 1,
        }),
      );
    });

    it('should find existing conversation for the same clinic', async () => {
      // 같은 클리닉에서 기존 대화 정상 조회
      const existingConversation = makeConversation({
        id: 40,
        clinicId: 1,
        channelConfigId: 100,
      });

      const resolvedConfig: ResolvedChannelConfig = {
        clinicId: 1,
        channelConfigId: 100,
      };

      const event = makeMessageEvent();
      mockWhatsAppAdapter.parseWebhookPayload.mockReturnValue(event);
      mockMessageRepository.findByChannelMessageId.mockResolvedValue(null);

      // 1차: channelConfigId=100으로 조회 → 기존 대화 반환
      mockConversationRepository.findByChannelConversationId
        .mockResolvedValueOnce(existingConversation);

      mockConversationRepository.update.mockResolvedValue({ ...existingConversation, unreadCount: 1 });
      mockMessageRepository.create.mockResolvedValue(makeMessage(40));

      await service.handleTwilioWebhook({}, resolvedConfig);

      // 새 대화를 생성하지 않고 기존 대화 사용
      expect(mockConversationRepository.create).not.toHaveBeenCalled();
      // 2차 폴백 조회가 발생하지 않아야 함 (1차에서 찾았으므로)
      expect(mockConversationRepository.findByChannelConversationId).toHaveBeenCalledTimes(1);
    });
  });

  describe('without gateway', () => {
    it('should handle message event without WebSocket gateway', async () => {
      const serviceNoGateway = new WebhookService(
        mockOptions,
        mockConversationRepository,
        mockMessageRepository,
        undefined, // contactChannelRepository (optional)
        mockWhatsAppAdapter as unknown as WhatsAppAdapter,
        mockInstagramAdapter as unknown as InstagramAdapter,
        null,
        mockConversationService as unknown as ConversationService,
        mockMessageService as unknown as MessageService,
      );

      const mockEvent = {
        type: 'message' as const,
        channelConversationId: 'CH123',
        contactIdentifier: '+821012345678',
        message: {
          channelMessageId: 'IM999',
          direction: 'inbound' as const,
          senderName: 'Customer',
          contentType: 'text' as const,
          contentText: 'No gateway test',
          timestamp: new Date(),
        },
      };

      mockWhatsAppAdapter.parseWebhookPayload.mockReturnValue(mockEvent);

      const mockConversation: IConversation = {
        id: 1,
        channel: 'whatsapp',
        channelConversationId: 'CH123',
        contactIdentifier: '+821012345678',
        contactName: null,
        status: 'open',
        tags: [],
        assignedUserId: null,
        unreadCount: 0,
        lastMessageAt: null,
        lastMessagePreview: null,
        metadata: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      const mockMessage: IMessage = {
        id: 1,
        conversationId: 1,
        channelMessageId: 'IM999',
        direction: 'inbound',
        senderName: 'Customer',
        senderUserId: null,
        contentType: 'text',
        contentText: 'No gateway test',
        contentMediaUrl: null,
        status: 'delivered',
        metadata: null,
        createdAt: new Date(),
      };

      mockConversationRepository.findByChannelConversationId.mockResolvedValue(null);
      mockConversationRepository.create.mockResolvedValue(mockConversation);
      mockConversationRepository.update.mockResolvedValue({ ...mockConversation, unreadCount: 1 });
      mockMessageRepository.findByChannelMessageId.mockResolvedValue(null);
      mockMessageRepository.create.mockResolvedValue(mockMessage);

      // Should not throw even without gateway
      await expect(serviceNoGateway.handleTwilioWebhook({})).resolves.not.toThrow();
    });
  });
});
