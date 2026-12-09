import { MessageService } from './message.service';
import { WhatsAppAdapter } from '../adapters/whatsapp.adapter';
import { InstagramAdapter } from '../adapters/instagram.adapter';
import { ConversationService } from './conversation.service';
import { NotFoundException } from '@nestjs/common';
import type { IMessageRepository, IMessage } from '../interfaces';

// Mock Message repository (implementing IMessageRepository interface)
const mockMessageRepository: jest.Mocked<IMessageRepository> = {
  findByConversation: jest.fn(),
  findOne: jest.fn(),
  findByChannelMessageId: jest.fn(),
  create: jest.fn(),
  updateStatus: jest.fn(),
};

// Mock WhatsApp adapter
const mockWhatsAppAdapter = {
  sendMessage: jest.fn(),
  sendTemplateMessage: jest.fn(),
};

// Mock Conversation service
const mockConversationService = {
  findOne: jest.fn(),
  updateLastMessage: jest.fn(),
  incrementUnreadCount: jest.fn(),
};

const mockInstagramAdapter = {
  sendMessage: jest.fn(),
  sendTemplateMessage: jest.fn(),
};

describe('MessageService', () => {
  let service: MessageService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new MessageService(
      mockMessageRepository,
      undefined,
      mockWhatsAppAdapter as unknown as WhatsAppAdapter,
      mockInstagramAdapter as unknown as InstagramAdapter,
      mockConversationService as unknown as ConversationService,
    );
  });

  describe('findByConversation', () => {
    it('should return messages for a conversation', async () => {
      const mockMessages: IMessage[] = [
        {
          id: 1,
          conversationId: 1,
          channelMessageId: 'MSG1',
          direction: 'inbound',
          senderName: null,
          senderUserId: null,
          contentType: 'text',
          contentText: 'First',
          contentMediaUrl: null,
          status: 'delivered',
          metadata: null,
          createdAt: new Date('2024-01-30T10:00:00Z'),
        },
        {
          id: 2,
          conversationId: 1,
          channelMessageId: 'MSG2',
          direction: 'inbound',
          senderName: null,
          senderUserId: null,
          contentType: 'text',
          contentText: 'Second',
          contentMediaUrl: null,
          status: 'delivered',
          metadata: null,
          createdAt: new Date('2024-01-30T10:01:00Z'),
        },
      ];

      mockMessageRepository.findByConversation.mockResolvedValue(mockMessages);

      const result = await service.findByConversation(1, { limit: 50 });

      expect(mockMessageRepository.findByConversation).toHaveBeenCalledWith(1, { limit: 50 });
      expect(result).toEqual(mockMessages);
    });

    it('should apply before cursor if provided', async () => {
      mockMessageRepository.findByConversation.mockResolvedValue([]);

      await service.findByConversation(1, { before: '5' });

      expect(mockMessageRepository.findByConversation).toHaveBeenCalledWith(1, { before: '5' });
    });

    it('should use default options when not provided', async () => {
      mockMessageRepository.findByConversation.mockResolvedValue([]);

      await service.findByConversation(1);

      expect(mockMessageRepository.findByConversation).toHaveBeenCalledWith(1, undefined);
    });
  });

  describe('findOne', () => {
    it('should return a message by id', async () => {
      const mockMessage: IMessage = {
        id: 1,
        conversationId: 1,
        channelMessageId: 'MSG1',
        direction: 'inbound',
        senderName: null,
        senderUserId: null,
        contentType: 'text',
        contentText: 'Hello',
        contentMediaUrl: null,
        status: 'delivered',
        metadata: null,
        createdAt: new Date(),
      };

      mockMessageRepository.findOne.mockResolvedValue(mockMessage);

      const result = await service.findOne(1);

      expect(result).toEqual(mockMessage);
      expect(mockMessageRepository.findOne).toHaveBeenCalledWith(1);
    });

    it('should throw NotFoundException if message not found', async () => {
      mockMessageRepository.findOne.mockResolvedValue(null);

      await expect(service.findOne(999)).rejects.toThrow(NotFoundException);
      await expect(service.findOne(999)).rejects.toThrow('Message #999 not found');
    });
  });

  describe('create', () => {
    it('should create and save a message', async () => {
      const messageData: Partial<IMessage> = {
        conversationId: 1,
        channelMessageId: 'MSG123',
        direction: 'inbound',
        contentType: 'text',
        contentText: 'Hello',
      };

      const createdMessage: IMessage = {
        id: 1,
        conversationId: 1,
        channelMessageId: 'MSG123',
        direction: 'inbound',
        senderName: null,
        senderUserId: null,
        contentType: 'text',
        contentText: 'Hello',
        contentMediaUrl: null,
        status: 'delivered',
        metadata: null,
        createdAt: new Date(),
      };

      mockMessageRepository.create.mockResolvedValue(createdMessage);

      const result = await service.create(messageData);

      expect(mockMessageRepository.create).toHaveBeenCalledWith(messageData);
      expect(result).toEqual(createdMessage);
    });
  });

  describe('sendMessage', () => {
    const mockConversation = {
      id: 1,
      contactIdentifier: '+821012345678',
      channel: 'whatsapp' as const,
    };

    beforeEach(() => {
      mockConversationService.findOne.mockResolvedValue(mockConversation);
    });

    it('should send a text message successfully', async () => {
      mockWhatsAppAdapter.sendMessage.mockResolvedValue({
        success: true,
        channelMessageId: 'SM123456',
      });

      const savedMessage: IMessage = {
        id: 1,
        conversationId: 1,
        channelMessageId: 'SM123456',
        direction: 'outbound',
        senderName: null,
        senderUserId: null,
        contentType: 'text',
        contentText: 'Hello customer',
        contentMediaUrl: null,
        status: 'sent',
        metadata: null,
        createdAt: new Date(),
      };

      mockMessageRepository.create.mockResolvedValue(savedMessage);

      const result = await service.sendMessage(1, {
        contentType: 'text',
        contentText: 'Hello customer',
      });

      expect(mockWhatsAppAdapter.sendMessage).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          type: 'text',
          text: 'Hello customer',
          mediaUrl: undefined,
          replyToExternalId: undefined,
        }),
        undefined,
      );
      expect(result).toEqual(savedMessage);
      expect(mockConversationService.updateLastMessage).toHaveBeenCalled();
    });

    it('should fall back to a local id when the adapter returns an empty channelMessageId', async () => {
      // Regression (MW-90 Bug 1): the send path must never persist '' — `||`
      // (not `??`) ensures an empty-string send result also gets a local id.
      mockWhatsAppAdapter.sendMessage.mockResolvedValue({
        success: true,
        channelMessageId: '',
      });
      mockMessageRepository.create.mockResolvedValue({} as IMessage);

      await service.sendMessage(1, {
        contentType: 'text',
        contentText: 'Hello',
      });

      expect(mockMessageRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          channelMessageId: expect.stringMatching(/^local-/),
        }),
      );
    });

    it('should send an image message', async () => {
      mockWhatsAppAdapter.sendMessage.mockResolvedValue({
        success: true,
        channelMessageId: 'SM_IMG123',
      });

      const savedMessage: IMessage = {
        id: 2,
        conversationId: 1,
        channelMessageId: 'SM_IMG123',
        direction: 'outbound',
        senderName: null,
        senderUserId: null,
        contentType: 'image',
        contentText: null,
        contentMediaUrl: 'https://example.com/image.jpg',
        status: 'sent',
        metadata: null,
        createdAt: new Date(),
      };

      mockMessageRepository.create.mockResolvedValue(savedMessage);

      await service.sendMessage(1, {
        contentType: 'image',
        contentMediaUrl: 'https://example.com/image.jpg',
      });

      expect(mockWhatsAppAdapter.sendMessage).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          type: 'image',
          text: undefined,
          mediaUrl: 'https://example.com/image.jpg',
          replyToExternalId: undefined,
        }),
        undefined,
      );
    });

    it('should send a template message', async () => {
      mockWhatsAppAdapter.sendTemplateMessage.mockResolvedValue({
        success: true,
        channelMessageId: 'SM_TPL123',
      });

      const savedMessage: IMessage = {
        id: 3,
        conversationId: 1,
        channelMessageId: 'SM_TPL123',
        direction: 'outbound',
        senderName: null,
        senderUserId: null,
        contentType: 'template',
        contentText: null,
        contentMediaUrl: null,
        status: 'sent',
        metadata: null,
        createdAt: new Date(),
      };

      mockMessageRepository.create.mockResolvedValue(savedMessage);

      await service.sendMessage(1, {
        contentType: 'template',
        templateId: 'HX_WELCOME',
        templateVariables: { name: 'John' },
      });

      expect(mockWhatsAppAdapter.sendTemplateMessage).toHaveBeenCalledWith(
        expect.any(String),
        'HX_WELCOME',
        { name: 'John' },
        undefined,
      );
    });

    // 어느 템플릿을 보냈는지는 발송 시점에만 알 수 있다 — 저장하지 않으면
    // `content_type='template'` 과 렌더된 본문만 남아 복원할 길이 없다.
    // 후속 발송(예: 폼 안내 뒤 리마인드)이 "그 템플릿이 언제 나갔나"를 기준으로 삼는다.
    it('records the template SID in metadata so the sent template is identifiable', async () => {
      mockWhatsAppAdapter.sendTemplateMessage.mockResolvedValue({
        success: true,
        channelMessageId: 'SM_TPL124',
      });
      mockMessageRepository.create.mockResolvedValue({
        id: 4,
        conversationId: 1,
        channelMessageId: 'SM_TPL124',
        direction: 'outbound',
        senderName: null,
        senderUserId: null,
        contentType: 'template',
        contentText: 'Hello John',
        contentMediaUrl: null,
        status: 'sent',
        metadata: { templateSid: 'HX_WELCOME' },
        createdAt: new Date(),
      } as IMessage);

      await service.sendMessage(1, {
        contentType: 'template',
        contentText: 'Hello John',
        templateId: 'HX_WELCOME',
        templateVariables: { name: 'John' },
      });

      expect(mockMessageRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          contentType: 'template',
          metadata: { templateSid: 'HX_WELCOME' },
        }),
      );
    });

    it('leaves metadata null for non-template messages', async () => {
      mockWhatsAppAdapter.sendMessage.mockResolvedValue({
        success: true,
        channelMessageId: 'SM_TXT1',
      });
      mockMessageRepository.create.mockResolvedValue({
        id: 5,
        conversationId: 1,
        channelMessageId: 'SM_TXT1',
        direction: 'outbound',
        senderName: null,
        senderUserId: null,
        contentType: 'text',
        contentText: 'hi',
        contentMediaUrl: null,
        status: 'sent',
        metadata: null,
        createdAt: new Date(),
      } as IMessage);

      await service.sendMessage(1, { contentType: 'text', contentText: 'hi' });

      expect(mockMessageRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({ metadata: null }),
      );
    });

    it('should throw error when message send fails', async () => {
      mockWhatsAppAdapter.sendMessage.mockResolvedValue({
        success: false,
        error: 'Invalid recipient',
      });

      await expect(
        service.sendMessage(1, {
          contentType: 'text',
          contentText: 'Hello',
        }),
      ).rejects.toThrow('Failed to send message: Invalid recipient');
    });

    // DEV-236: 보낸 뒤 저장하는 사이 echo 웹훅(Instagram)이 같은 channelMessageId 를 먼저
    // 저장할 수 있다. 메시지는 이미 나갔으므로 발송 실패로 돌려주면 안 된다 — 직원이 다시 보낸다.
    describe('channelMessageId 가 먼저 저장된 경우 (DEV-236)', () => {
      const savedByEcho: IMessage = {
        id: 77,
        conversationId: 1,
        channelMessageId: 'SM_RACE',
        direction: 'outbound',
        senderName: null,
        senderUserId: null,
        contentType: 'text',
        contentText: 'Hello',
        contentMediaUrl: null,
        status: 'sent',
        metadata: null,
        createdAt: new Date(),
      };

      beforeEach(() => {
        mockWhatsAppAdapter.sendMessage.mockResolvedValue({
          success: true,
          channelMessageId: 'SM_RACE',
        });
      });

      it('23505 로 저장이 실패하고 같은 메시지가 있으면 그 메시지를 돌려준다', async () => {
        mockMessageRepository.create.mockRejectedValue(
          Object.assign(new Error('duplicate key'), { code: '23505' }),
        );
        mockMessageRepository.findByChannelMessageId.mockResolvedValue(savedByEcho);

        const result = await service.sendMessage(1, { contentType: 'text', contentText: 'Hello' });

        expect(result).toBe(savedByEcho);
        expect(mockMessageRepository.findByChannelMessageId).toHaveBeenCalledWith('SM_RACE');
        expect(mockConversationService.updateLastMessage).toHaveBeenCalled();
      });

      it('23505 인데 같은 메시지를 못 찾으면 오류를 그대로 올린다', async () => {
        const error = Object.assign(new Error('duplicate key'), { code: '23505' });
        mockMessageRepository.create.mockRejectedValue(error);
        mockMessageRepository.findByChannelMessageId.mockResolvedValue(null);

        await expect(
          service.sendMessage(1, { contentType: 'text', contentText: 'Hello' }),
        ).rejects.toBe(error);
      });

      it('중복이 아닌 저장 오류는 다시 찾지 않고 그대로 올린다', async () => {
        const error = new Error('connection terminated');
        mockMessageRepository.create.mockRejectedValue(error);

        await expect(
          service.sendMessage(1, { contentType: 'text', contentText: 'Hello' }),
        ).rejects.toBe(error);
        expect(mockMessageRepository.findByChannelMessageId).not.toHaveBeenCalled();
      });
    });

    it('should include sender user id when provided', async () => {
      mockWhatsAppAdapter.sendMessage.mockResolvedValue({
        success: true,
        channelMessageId: 'SM_USER123',
      });

      const savedMessage: IMessage = {
        id: 4,
        conversationId: 1,
        channelMessageId: 'SM_USER123',
        direction: 'outbound',
        senderName: null,
        senderUserId: 42,
        contentType: 'text',
        contentText: 'From agent',
        contentMediaUrl: null,
        status: 'sent',
        metadata: null,
        createdAt: new Date(),
      };

      mockMessageRepository.create.mockResolvedValue(savedMessage);

      await service.sendMessage(
        1,
        { contentType: 'text', contentText: 'From agent' },
        42,
      );

      expect(mockMessageRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          senderUserId: 42,
        }),
      );
    });

    it('should update last message preview with media placeholder', async () => {
      mockWhatsAppAdapter.sendMessage.mockResolvedValue({
        success: true,
        channelMessageId: 'SM_MEDIA123',
      });

      const savedMessage: IMessage = {
        id: 5,
        conversationId: 1,
        channelMessageId: 'SM_MEDIA123',
        direction: 'outbound',
        senderName: null,
        senderUserId: null,
        contentType: 'file',
        contentText: null,
        contentMediaUrl: 'https://example.com/doc.pdf',
        status: 'sent',
        metadata: null,
        createdAt: new Date(),
      };

      mockMessageRepository.create.mockResolvedValue(savedMessage);

      await service.sendMessage(1, {
        contentType: 'file',
        contentMediaUrl: 'https://example.com/doc.pdf',
      });

      expect(mockConversationService.updateLastMessage).toHaveBeenCalledWith(
        1,
        '[Media]',
        expect.any(Date),
      );
    });
  });

  describe('createFromWebhook', () => {
    const webhookData = {
      channelMessageId: 'WH_MSG123',
      direction: 'inbound' as const,
      senderName: 'Customer',
      contentType: 'text',
      contentText: 'Hello from webhook',
      timestamp: new Date('2024-01-30T10:00:00Z'),
      metadata: { source: 'whatsapp' },
    };

    it('should create a message from webhook data', async () => {
      mockMessageRepository.findByChannelMessageId.mockResolvedValue(null);

      const createdMessage: IMessage = {
        id: 1,
        conversationId: 1,
        channelMessageId: 'WH_MSG123',
        direction: 'inbound',
        senderName: 'Customer',
        senderUserId: null,
        contentType: 'text',
        contentText: 'Hello from webhook',
        contentMediaUrl: null,
        status: 'delivered',
        metadata: { source: 'whatsapp' },
        createdAt: new Date(),
      };

      mockMessageRepository.create.mockResolvedValue(createdMessage);

      const result = await service.createFromWebhook(1, webhookData);

      expect(result).toEqual(createdMessage);
      expect(mockConversationService.incrementUnreadCount).toHaveBeenCalledWith(1);
      expect(mockConversationService.updateLastMessage).toHaveBeenCalledWith(
        1,
        'Hello from webhook',
        webhookData.timestamp,
      );
    });

    it('should return existing message if already exists', async () => {
      const existingMessage: IMessage = {
        id: 99,
        conversationId: 1,
        channelMessageId: 'WH_MSG123',
        direction: 'inbound',
        senderName: 'Customer',
        senderUserId: null,
        contentType: 'text',
        contentText: 'Hello from webhook',
        contentMediaUrl: null,
        status: 'delivered',
        metadata: null,
        createdAt: new Date(),
      };

      mockMessageRepository.findByChannelMessageId.mockResolvedValue(existingMessage);

      const result = await service.createFromWebhook(1, webhookData);

      expect(result).toEqual(existingMessage);
      expect(mockMessageRepository.create).not.toHaveBeenCalled();
    });

    it('should not increment unread for outbound messages', async () => {
      mockMessageRepository.findByChannelMessageId.mockResolvedValue(null);

      const outboundData = { ...webhookData, direction: 'outbound' as const };
      const createdMessage: IMessage = {
        id: 2,
        conversationId: 1,
        channelMessageId: 'WH_MSG123',
        direction: 'outbound',
        senderName: 'Agent',
        senderUserId: null,
        contentType: 'text',
        contentText: 'Hello from webhook',
        contentMediaUrl: null,
        status: 'sent',
        metadata: null,
        createdAt: new Date(),
      };

      mockMessageRepository.create.mockResolvedValue(createdMessage);

      await service.createFromWebhook(1, outboundData);

      expect(mockConversationService.incrementUnreadCount).not.toHaveBeenCalled();
    });

    it('should use media placeholder for messages without text', async () => {
      mockMessageRepository.findByChannelMessageId.mockResolvedValue(null);

      const mediaData = {
        ...webhookData,
        contentType: 'image',
        contentText: undefined,
        contentMediaUrl: 'https://example.com/image.jpg',
      };
      const createdMessage: IMessage = {
        id: 3,
        conversationId: 1,
        channelMessageId: 'WH_MSG123',
        direction: 'inbound',
        senderName: 'Customer',
        senderUserId: null,
        contentType: 'image',
        contentText: null,
        contentMediaUrl: 'https://example.com/image.jpg',
        status: 'delivered',
        metadata: null,
        createdAt: new Date(),
      };

      mockMessageRepository.create.mockResolvedValue(createdMessage);

      await service.createFromWebhook(1, mediaData);

      expect(mockConversationService.updateLastMessage).toHaveBeenCalledWith(
        1,
        '[Media]',
        webhookData.timestamp,
      );
    });
  });

  describe('updateStatus', () => {
    it('should update message status', async () => {
      await service.updateStatus('MSG123', 'delivered');

      expect(mockMessageRepository.updateStatus).toHaveBeenCalledWith('MSG123', 'delivered', undefined);
    });

    it('should handle read status', async () => {
      await service.updateStatus('MSG456', 'read');

      expect(mockMessageRepository.updateStatus).toHaveBeenCalledWith('MSG456', 'read', undefined);
    });

    it('should handle sent status', async () => {
      await service.updateStatus('MSG789', 'sent');

      expect(mockMessageRepository.updateStatus).toHaveBeenCalledWith('MSG789', 'sent', undefined);
    });
  });
});
