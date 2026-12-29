import { BadRequestException, Logger } from '@nestjs/common';
import { MessageService } from './message.service';
import { WhatsAppAdapter } from '../adapters/whatsapp.adapter';
import { WhatsAppCloudAdapter } from '../adapters/whatsapp-cloud.adapter';
import { InstagramAdapter } from '../adapters/instagram.adapter';
import { ConversationService } from './conversation.service';
import type { IConversation, IMessage, IMessageRepository, OmnichannelModuleOptions } from '../interfaces';

/**
 * AXRND-188: 채널 설정의 whatsappProvider 로 어댑터를 고르고, Cloud 번호의 템플릿은 호스트 변환 함수를 거친다.
 * 재발송은 새 메시지 id 로 행을 옮겨야 이후 상태 콜백이 닿는다.
 */
const messageRepository: jest.Mocked<IMessageRepository> = {
  findByConversation: jest.fn(),
  findOne: jest.fn(),
  findByChannelMessageId: jest.fn(),
  create: jest.fn(),
  updateStatus: jest.fn(),
  updateChannelMessageId: jest.fn(),
};

const twilio = { sendMessage: jest.fn(), sendTemplateMessage: jest.fn(), fetchMessages: jest.fn() };
const cloud = { sendMessage: jest.fn(), sendTemplateMessage: jest.fn(), sendTemplate: jest.fn(), fetchMessages: jest.fn() };
const instagram = { sendMessage: jest.fn(), sendTemplateMessage: jest.fn() };
const conversationService = { findOne: jest.fn(), updateLastMessage: jest.fn(), incrementUnreadCount: jest.fn() };

const conversation: IConversation = {
  id: 501,
  channel: 'whatsapp',
  channelConversationId: 'whatsapp:+12025550142',
  contactIdentifier: 'whatsapp:+12025550142',
  contactName: 'Budi',
  status: 'open',
  tags: [],
  assignedUserId: 1,
  unreadCount: 0,
  lastMessageAt: null,
  lastMessagePreview: null,
  metadata: null,
  channelConfigId: 7,
  clinicId: 3,
  createdAt: new Date('2026-12-10T00:00:00Z'),
  updatedAt: new Date('2026-12-10T00:00:00Z'),
};

const failedMessage: IMessage = {
  id: 9001,
  conversationId: 501,
  channelMessageId: 'wamid.OLD',
  direction: 'outbound',
  senderName: 'Staff',
  senderUserId: 1,
  contentType: 'text',
  contentText: 'Halo',
  contentMediaUrl: null,
  status: 'failed',
  metadata: null,
  createdAt: new Date('2026-12-10T00:00:00Z'),
};

describe('MessageService — WhatsApp 공급사 선택 (AXRND-188)', () => {
  let credentialsResolver: jest.Mock;
  let templateResolver: jest.Mock;

  const build = (options: Partial<OmnichannelModuleOptions> = {}, withCloud = true) =>
    new MessageService(
      messageRepository,
      {
        channelCredentialsResolver: credentialsResolver,
        whatsappCloudTemplateResolver: templateResolver,
        ...options,
      } as OmnichannelModuleOptions,
      twilio as unknown as WhatsAppAdapter,
      instagram as unknown as InstagramAdapter,
      conversationService as unknown as ConversationService,
      withCloud ? (cloud as unknown as WhatsAppCloudAdapter) : undefined,
    );

  beforeEach(() => {
    jest.resetAllMocks();
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    credentialsResolver = jest.fn().mockResolvedValue({
      whatsappProvider: 'meta_cloud',
      whatsappCloud: { phoneNumberId: 'PNID' },
    });
    templateResolver = jest.fn();
    conversationService.findOne.mockResolvedValue(conversation);
    messageRepository.create.mockImplementation(async (data) => ({ ...failedMessage, ...data, id: 9100 }) as IMessage);
    cloud.sendMessage.mockResolvedValue({ success: true, channelMessageId: 'wamid.NEW' });
    cloud.sendTemplate.mockResolvedValue({ success: true, channelMessageId: 'wamid.T' });
    twilio.sendMessage.mockResolvedValue({ success: true, channelMessageId: 'SM1' });
    twilio.sendTemplateMessage.mockResolvedValue({ success: true, channelMessageId: 'SM2' });
  });

  afterEach(() => jest.restoreAllMocks());

  describe('sendMessage', () => {
    it('meta_cloud 채널은 Cloud 어댑터로 보낸다', async () => {
      const service = build();
      await service.sendMessage(501, { contentType: 'text', contentText: 'Halo' } as never, 1, 'Staff');

      expect(cloud.sendMessage).toHaveBeenCalledWith(
        'whatsapp:+12025550142',
        expect.objectContaining({ type: 'text', text: 'Halo' }),
        expect.objectContaining({ whatsappProvider: 'meta_cloud' }),
      );
      expect(twilio.sendMessage).not.toHaveBeenCalled();
      expect(messageRepository.create).toHaveBeenCalledWith(expect.objectContaining({ channelMessageId: 'wamid.NEW' }));
    });

    it('whatsappProvider 가 없으면 지금처럼 Twilio', async () => {
      credentialsResolver.mockResolvedValue({ twilio: { accountSid: 'AC', authToken: 't' } });
      await build().sendMessage(501, { contentType: 'text', contentText: 'Halo' } as never);
      expect(twilio.sendMessage).toHaveBeenCalled();
      expect(cloud.sendMessage).not.toHaveBeenCalled();
    });

    it('Instagram 대화는 공급사 값과 무관하게 Instagram 어댑터', async () => {
      conversationService.findOne.mockResolvedValue({ ...conversation, channel: 'instagram' });
      instagram.sendMessage.mockResolvedValue({ success: true, channelMessageId: 'ig1' });
      await build().sendMessage(501, { contentType: 'text', contentText: 'Halo' } as never);
      expect(instagram.sendMessage).toHaveBeenCalled();
      expect(cloud.sendMessage).not.toHaveBeenCalled();
    });

    it('meta_cloud 인데 Cloud 어댑터가 없으면 Twilio 로 떨어지지 않고 거부한다', async () => {
      await expect(
        build({}, false).sendMessage(501, { contentType: 'text', contentText: 'Halo' } as never),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(twilio.sendMessage).not.toHaveBeenCalled();
    });

    it('Cloud 발송 실패는 BadRequest 로 — 저장하지 않는다', async () => {
      cloud.sendMessage.mockResolvedValue({ success: false, error: '[131047] Re-engagement message', errorCode: 131047 });
      await expect(
        build().sendMessage(501, { contentType: 'text', contentText: 'Halo' } as never),
      ).rejects.toThrow('131047');
      expect(messageRepository.create).not.toHaveBeenCalled();
    });
  });

  describe('저장 로그의 메시지 id (MD-772)', () => {
    const WAMID = 'wamid.HQsxMjAyNTU1MDE0MhUCABEYEjNFQjBBMUIyQzNENEU1RjZBNwA=';

    it('발송 직후 동시 저장 — 경고에 끝자리만 남긴다', async () => {
      const warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      cloud.sendMessage.mockResolvedValue({ success: true, channelMessageId: WAMID });
      messageRepository.create.mockRejectedValue(Object.assign(new Error('duplicate key'), { code: '23505' }));
      messageRepository.findByChannelMessageId.mockResolvedValue({ ...failedMessage, channelMessageId: WAMID });

      const result = await build().sendMessage(501, { contentType: 'text', contentText: 'Halo' }, 1);

      expect(result.channelMessageId).toBe(WAMID);
      const logged = JSON.stringify(warnSpy.mock.calls);
      expect(logged).toContain('Message wamid.…NEU1RjZBNwA= was saved concurrently');
      expect(logged).not.toContain(WAMID);
    });

    it('이미 저장된 수신 메시지 — 끝자리만 남긴다', async () => {
      const logSpy = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
      messageRepository.findByChannelMessageId.mockResolvedValue({ ...failedMessage, channelMessageId: WAMID });

      await build().createFromWebhook(501, {
        channelMessageId: WAMID,
        direction: 'inbound',
        contentType: 'text',
        contentText: 'Halo',
        timestamp: new Date('2026-12-10T00:00:00Z'),
      });

      const logged = JSON.stringify(logSpy.mock.calls);
      expect(logged).toContain('Message wamid.…NEU1RjZBNwA= already exists');
      expect(logged).not.toContain(WAMID);
    });
  });

  describe('템플릿', () => {
    it('ContentSid 를 호스트 변환 함수로 바꿔 Cloud 템플릿으로 보내고, 둘 다 기록한다', async () => {
      templateResolver.mockResolvedValue({ name: 'booking_reminder', language: 'id' });

      await build().sendMessage(501, {
        contentType: 'template',
        templateId: 'HX0123456789abcdef0123456789abcdef',
        templateVariables: { '1': 'Budi' },
      } as never);

      expect(templateResolver).toHaveBeenCalledWith(
        'HX0123456789abcdef0123456789abcdef',
        { '1': 'Budi' },
        { channelConfigId: 7, clinicId: 3 },
      );
      expect(cloud.sendTemplate).toHaveBeenCalledWith(
        'whatsapp:+12025550142',
        { name: 'booking_reminder', language: 'id' },
        { '1': 'Budi' },
        expect.objectContaining({ whatsappProvider: 'meta_cloud' }),
      );
      expect(messageRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          metadata: { templateSid: 'HX0123456789abcdef0123456789abcdef', cloudTemplate: 'cloud:id:booking_reminder' },
        }),
      );
    });

    it('cloud:<언어>:<이름> 으로 넘기면 변환 함수를 거치지 않는다', async () => {
      await build().sendMessage(501, { contentType: 'template', templateId: 'cloud:en_US:hello_world' } as never);
      expect(templateResolver).not.toHaveBeenCalled();
      expect(cloud.sendTemplate).toHaveBeenCalledWith(
        expect.anything(),
        { name: 'hello_world', language: 'en_US' },
        {},
        expect.anything(),
      );
    });

    it('대응이 없으면(null) 보내지 않고 거부한다', async () => {
      templateResolver.mockResolvedValue(null);
      await expect(
        build().sendMessage(501, { contentType: 'template', templateId: 'HXunknown' } as never),
      ).rejects.toThrow('HXunknown');
      expect(cloud.sendTemplate).not.toHaveBeenCalled();
    });

    it('변환 함수가 없어도 거부한다', async () => {
      await expect(
        build({ whatsappCloudTemplateResolver: undefined }).sendMessage(501, {
          contentType: 'template',
          templateId: 'HX1',
        } as never),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('Twilio 채널의 템플릿은 지금처럼 ContentSid 그대로 · cloudTemplate 기록 없음', async () => {
      credentialsResolver.mockResolvedValue({});
      await build().sendMessage(501, { contentType: 'template', templateId: 'HX1', templateVariables: {} } as never);
      expect(twilio.sendTemplateMessage).toHaveBeenCalledWith('whatsapp:+12025550142', 'HX1', {}, {});
      expect(templateResolver).not.toHaveBeenCalled();
      expect(messageRepository.create).toHaveBeenCalledWith(expect.objectContaining({ metadata: { templateSid: 'HX1' } }));
    });
  });

  describe('resendMessage', () => {
    beforeEach(() => {
      messageRepository.findOne.mockResolvedValue(failedMessage);
    });

    it('새 메시지 id 로 행을 옮기고 그 id 로 상태를 갱신한다', async () => {
      await build().resendMessage(9001);

      expect(cloud.sendMessage).toHaveBeenCalled();
      expect(messageRepository.updateChannelMessageId).toHaveBeenCalledWith(9001, 'wamid.NEW');
      expect(messageRepository.updateStatus).toHaveBeenCalledWith('wamid.NEW', 'sent', {
        errorCode: undefined,
        errorMessage: undefined,
      });
    });

    it('저장소가 id 변경을 지원하지 않으면 옛 id 로 갱신하고 경고한다(기존 동작)', async () => {
      const { updateChannelMessageId, ...withoutUpdate } = messageRepository;
      void updateChannelMessageId;
      const warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      const service = new MessageService(
        withoutUpdate as IMessageRepository,
        { channelCredentialsResolver: credentialsResolver } as OmnichannelModuleOptions,
        twilio as unknown as WhatsAppAdapter,
        instagram as unknown as InstagramAdapter,
        conversationService as unknown as ConversationService,
        cloud as unknown as WhatsAppCloudAdapter,
      );

      await service.resendMessage(9001);

      expect(messageRepository.updateStatus).toHaveBeenCalledWith('wamid.OLD', 'sent', expect.anything());
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('updateChannelMessageId'));
    });

    it('id 교체가 실패해도 던지지 않는다 — 메시지는 이미 나갔다', async () => {
      messageRepository.updateChannelMessageId!.mockRejectedValue(new Error('unique violation'));
      await expect(build().resendMessage(9001)).resolves.toBeDefined();
      expect(messageRepository.updateStatus).toHaveBeenCalledWith('wamid.OLD', 'sent', expect.anything());
    });

    it('어댑터가 같은 id 를 돌려주면 옮기지 않는다', async () => {
      cloud.sendMessage.mockResolvedValue({ success: true, channelMessageId: 'wamid.OLD' });
      await build().resendMessage(9001);
      expect(messageRepository.updateChannelMessageId).not.toHaveBeenCalled();
      expect(messageRepository.updateStatus).toHaveBeenCalledWith('wamid.OLD', 'sent', expect.anything());
    });

    it('로그에는 새 id 의 끝자리만 남긴다 — wamid 는 고객 번호를 담고 있다 (MD-772)', async () => {
      const WAMID = 'wamid.HQsxMjAyNTU1MDE0MhUCABEYEjNFQjBBMUIyQzNENEU1RjZBNwA=';
      const logSpy = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
      const warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      cloud.sendMessage.mockResolvedValue({ success: true, channelMessageId: WAMID });

      await build().resendMessage(9001);
      expect(messageRepository.updateChannelMessageId).toHaveBeenCalledWith(9001, WAMID);
      messageRepository.updateChannelMessageId!.mockRejectedValue(new Error('unique violation'));
      await build().resendMessage(9001);

      const logged = JSON.stringify([...logSpy.mock.calls, ...warnSpy.mock.calls]);
      expect(logged).toContain('resent successfully (new id: wamid.…NEU1RjZBNwA=)');
      expect(logged).toContain('resent as wamid.…NEU1RjZBNwA=, but updating');
      expect(logged).not.toContain(WAMID);
    });

    it('저장소가 id 변경을 지원하지 않을 때의 경고에도 끝자리만 남긴다 (MD-772)', async () => {
      const WAMID = 'wamid.HQsxMjAyNTU1MDE0MhUCABEYEjNFQjBBMUIyQzNENEU1RjZBNwA=';
      const warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      cloud.sendMessage.mockResolvedValue({ success: true, channelMessageId: WAMID });
      const original = messageRepository.updateChannelMessageId;
      messageRepository.updateChannelMessageId = undefined;
      try {
        await build().resendMessage(9001);
      } finally {
        messageRepository.updateChannelMessageId = original;
      }
      const logged = JSON.stringify(warnSpy.mock.calls);
      expect(logged).toContain('resent as wamid.…NEU1RjZBNwA=, but messageRepository');
      expect(logged).not.toContain(WAMID);
    });

    it('재발송 실패면 아무것도 바꾸지 않는다', async () => {
      cloud.sendMessage.mockResolvedValue({ success: false, error: 'boom' });
      await expect(build().resendMessage(9001)).rejects.toBeInstanceOf(BadRequestException);
      expect(messageRepository.updateChannelMessageId).not.toHaveBeenCalled();
      expect(messageRepository.updateStatus).not.toHaveBeenCalled();
    });
  });

  describe('syncMessages', () => {
    it('Cloud 번호는 Cloud 어댑터에 묻는다(목록 API 가 없어 빈 배열)', async () => {
      cloud.fetchMessages.mockResolvedValue([]);
      messageRepository.findByConversation.mockResolvedValue([]);
      await build().syncMessages(501);
      expect(cloud.fetchMessages).toHaveBeenCalled();
      expect(twilio.fetchMessages).not.toHaveBeenCalled();
    });
  });
});
