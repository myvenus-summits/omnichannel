import { Logger } from '@nestjs/common';
import { WebhookService } from './webhook.service';
import { WhatsAppAdapter } from '../adapters/whatsapp.adapter';
import { InstagramAdapter } from '../adapters/instagram.adapter';
import { OmnichannelGateway } from '../gateways/omnichannel.gateway';
import { ConversationService } from './conversation.service';
import { MessageService } from './message.service';
import type { IConversationRepository, IMessageRepository, IConversation, IMessage } from '../interfaces';

/**
 * DEV-236: 직원이 Instagram DM 에 답장하면 Meta 가 같은 메시지를 echo 웹훅으로 다시 보낸다.
 * 답장 저장과 echo 가 겹치면 둘 다 `findByChannelMessageId` 에서 "없음" 을 보고 INSERT 해,
 * 늦은 쪽이 `channel_message_id` unique 위반(Postgres 23505)을 맞는다.
 * 이미 저장된 메시지이므로 웹훅 쪽은 건너뛰어야 한다 — 다른 오류는 그대로 올린다.
 */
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

const mockInstagramAdapter = {
  parseWebhookPayload: jest.fn(),
  fetchUserProfile: jest.fn(),
  channel: 'instagram' as const,
  // 서비스는 한 요청의 이벤트를 전부 받는다(AXRND-188 3차 ③) — 이 스펙은 이벤트 하나짜리 요청만 본다.
  // jest.fn 이 아니다 — beforeEach 의 resetAllMocks 가 구현을 지운다.
  parseWebhookEvents: (payload: unknown) => {
    const event = mockInstagramAdapter.parseWebhookPayload(payload);
    return { events: event ? [{ event, occurredAt: null, source: payload }] : [] };
  },
};

const mockGateway = {
  emitNewMessage: jest.fn(),
  emitConversationUpdate: jest.fn(),
};

const conversation: IConversation = {
  id: 101,
  channel: 'instagram',
  channelConversationId: 'IGCONV1',
  contactIdentifier: '17841400000000001',
  contactName: '@customer',
  status: 'open',
  tags: [],
  assignedUserId: 7,
  unreadCount: 0,
  lastMessageAt: null,
  lastMessagePreview: null,
  metadata: null,
  createdAt: new Date('2026-12-09T06:00:00Z'),
  updatedAt: new Date('2026-12-09T06:00:00Z'),
};

const savedBySendPath: IMessage = {
  id: 9001,
  conversationId: 101,
  channelMessageId: 'aWdf_ECHO_1',
  direction: 'outbound',
  senderName: 'Staff',
  senderUserId: 7,
  contentType: 'text',
  contentText: "We'll be happy to assist you!",
  contentMediaUrl: null,
  status: 'sent',
  metadata: null,
  createdAt: new Date('2026-12-09T06:43:04Z'),
};

const echoEvent = {
  type: 'message' as const,
  channelConversationId: 'IGCONV1',
  contactIdentifier: '17841400000000001',
  message: {
    channelMessageId: 'aWdf_ECHO_1',
    direction: 'outbound' as const,
    senderName: 'clinic',
    contentType: 'text' as const,
    contentText: "We'll be happy to assist you!",
    timestamp: new Date('2026-12-09T06:43:04Z'),
    metadata: { isEcho: true },
  },
};

/** TypeORM QueryFailedError 처럼 driver 오류의 code 를 자기 자신에도 싣는다. */
function uniqueViolation(): Error {
  const driverError = Object.assign(new Error('duplicate key'), { code: '23505' });
  return Object.assign(
    new Error('duplicate key value violates unique constraint "omni_messages_channel_message_id_key"'),
    { code: '23505', driverError },
  );
}

describe('WebhookService — channel_message_id 동시 저장 (DEV-236)', () => {
  let service: WebhookService;
  let warnSpy: jest.SpyInstance;

  beforeEach(() => {
    // clearAllMocks 는 mockResolvedValueOnce 큐를 남겨 다음 테스트로 샌다 — reset 으로 비운다.
    jest.resetAllMocks();
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    service = new WebhookService(
      undefined,
      mockConversationRepository,
      mockMessageRepository,
      undefined,
      {} as unknown as WhatsAppAdapter,
      mockInstagramAdapter as unknown as InstagramAdapter,
      mockGateway as unknown as OmnichannelGateway,
      {} as unknown as ConversationService,
      {} as unknown as MessageService,
    );
    mockInstagramAdapter.parseWebhookPayload.mockReturnValue(echoEvent);
    mockConversationRepository.findByChannelConversationId.mockResolvedValue(conversation);
    mockConversationRepository.update.mockResolvedValue(conversation);
  });

  afterEach(() => jest.restoreAllMocks());

  it('positive control: 중복이 없으면 저장하고 대화를 갱신한다', async () => {
    mockMessageRepository.findByChannelMessageId.mockResolvedValue(null);
    mockMessageRepository.create.mockResolvedValue(savedBySendPath);

    await service.handleMetaWebhook({ object: 'instagram' });

    expect(mockMessageRepository.create).toHaveBeenCalledTimes(1);
    expect(mockConversationRepository.update).toHaveBeenCalled();
    expect(mockGateway.emitNewMessage).toHaveBeenCalledWith(101, savedBySendPath);
  });

  it('INSERT 가 23505 로 실패하고 그 사이 저장된 메시지가 있으면 건너뛴다', async () => {
    mockMessageRepository.findByChannelMessageId
      .mockResolvedValueOnce(null) // 사전 확인 — 아직 없음
      .mockResolvedValueOnce(savedBySendPath); // 실패 뒤 재확인 — 답장 쪽이 먼저 저장
    mockMessageRepository.create.mockRejectedValue(uniqueViolation());

    await expect(service.handleMetaWebhook({ object: 'instagram' })).resolves.toBeUndefined();

    expect(mockMessageRepository.findByChannelMessageId).toHaveBeenLastCalledWith('aWdf_ECHO_1');
    expect(mockConversationRepository.update).not.toHaveBeenCalled();
    expect(mockGateway.emitNewMessage).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('aWdf_ECHO_1'));
  });

  it('code 가 driverError 에만 있어도 같은 중복으로 본다', async () => {
    const onlyDriver = Object.assign(new Error('duplicate'), { driverError: { code: '23505' } });
    mockMessageRepository.findByChannelMessageId
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(savedBySendPath);
    mockMessageRepository.create.mockRejectedValue(onlyDriver);

    await expect(service.handleMetaWebhook({ object: 'instagram' })).resolves.toBeUndefined();
    expect(mockGateway.emitNewMessage).not.toHaveBeenCalled();
  });

  it('23505 인데 다시 찾아도 없으면 숨기지 않고 그대로 올린다', async () => {
    mockMessageRepository.findByChannelMessageId.mockResolvedValue(null);
    const error = uniqueViolation();
    mockMessageRepository.create.mockRejectedValue(error);

    await expect(service.handleMetaWebhook({ object: 'instagram' })).rejects.toBe(error);
  });

  it('중복이 아닌 저장 오류는 그대로 올린다', async () => {
    mockMessageRepository.findByChannelMessageId.mockResolvedValue(null);
    const error = Object.assign(new Error('connection terminated'), { code: '57P01' });
    mockMessageRepository.create.mockRejectedValue(error);

    await expect(service.handleMetaWebhook({ object: 'instagram' })).rejects.toBe(error);
    expect(mockMessageRepository.findByChannelMessageId).toHaveBeenCalledTimes(1);
  });
});
