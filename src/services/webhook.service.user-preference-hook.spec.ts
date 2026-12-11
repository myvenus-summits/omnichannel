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
import type { UserPreferenceHookEvent } from '../providers/whatsapp-cloud/user-preference-events';

/**
 * AXRND-190: 마케팅 수신 설정 웹훅 → `onUserPreference`. 번호는 북미 가상 대역(555-01xx)만 쓴다.
 */
const BUSINESS = '12125550100';
const CUSTOMER = '12025550142';
const CUSTOMER_ADDR = `whatsapp:+${CUSTOMER}`;
const ACCOUNT = '102290129340398';
const HOUR = 60 * 60 * 1000;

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

const prefChange = (value: string, timestamp = Math.floor(Date.now() / 1000)) => ({
  field: 'user_preferences',
  value: {
    messaging_product: 'whatsapp',
    metadata: { display_phone_number: BUSINESS, phone_number_id: 'PNID' },
    contacts: [{ wa_id: CUSTOMER }],
    user_preferences: [
      { wa_id: CUSTOMER, detail: 'User requested', category: 'marketing_messages', value, timestamp },
    ],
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
  entry: [{ id: ACCOUNT, time: Math.floor(Date.now() / 1000), changes }],
});

describe('WebhookService — 마케팅 수신 설정 웹훅 훅 (AXRND-190)', () => {
  let conversationRepository: jest.Mocked<IConversationRepository>;
  let messageRepository: jest.Mocked<IMessageRepository>;
  let resolver: jest.Mock;
  let onUserPreference: jest.Mock;
  let store: jest.Mock;
  let warnSpy: jest.SpyInstance;
  let errorSpy: jest.SpyInstance;
  let service: WebhookService;
  const stored = new Map<string, IMessage>();
  const order: string[] = [];

  const build = (options: Partial<OmnichannelModuleOptions> = {}) => {
    const merged = {
      whatsappCloud: { accessToken: 'module-token' },
      webhookChannelResolver: resolver,
      onUserPreference,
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
        const saved = { ...(data as IMessage), id: 9100 + stored.size, createdAt: new Date() } as IMessage;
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
    store = jest.fn().mockResolvedValue(undefined);
    onUserPreference = jest.fn(async (event: UserPreferenceHookEvent) => {
      order.push(`preference:${event.preference}`);
    });
    build();
  });

  afterEach(() => jest.restoreAllMocks());

  it('정상: 정규화 이벤트를 훅에 넘긴다 — 채널 조회 · 대화 저장소는 건드리지 않는다', async () => {
    await service.handleWhatsAppCloudWebhook(payloadOf(prefChange('stop', 1765332100)));

    expect(onUserPreference).toHaveBeenCalledTimes(1);
    expect(onUserPreference.mock.calls[0][0]).toMatchObject({
      provider: 'meta_cloud',
      messagingAccountId: ACCOUNT,
      phoneNumberId: 'PNID',
      contactIdentifier: CUSTOMER_ADDR,
      preference: 'stop',
      occurredAt: new Date(1765332100 * 1000),
    });
    expect(resolver).not.toHaveBeenCalled();
    expect(messageRepository.create).not.toHaveBeenCalled();
  });

  it('정상: 메시지와 섞여 오면 메시지를 먼저 저장하고, 수신 설정은 온 순서대로 부른다', async () => {
    await service.handleWhatsAppCloudWebhook(payloadOf(prefChange('stop'), messageChange, prefChange('resume')));
    expect(order).toEqual(['message:wamid.IN1', 'preference:stop', 'preference:resume']);
  });

  it('실패: 훅이 실패하면 던져서(500) 재전송을 탄다 — 뒤 이벤트는 계속, 로그에 고객 번호가 없다', async () => {
    onUserPreference.mockRejectedValueOnce(new Error(`no patient for ${CUSTOMER}`));
    await expect(
      service.handleWhatsAppCloudWebhook(payloadOf(prefChange('stop'), prefChange('resume'))),
    ).rejects.toThrow();

    expect(onUserPreference.mock.calls.map((c) => c[0].preference)).toEqual(['stop', 'resume']);
    const logged = errorSpy.mock.calls.map((c) => String(c[0])).join('\n');
    expect(logged).toContain(`user_preference stop (account ${ACCOUNT})`);
    expect(logged).not.toContain(CUSTOMER);
  });

  it('실패: 오래된 실패는 격리한다 — kind user_preference · id 없음 · 본문을 다시 처리하면 훅을 다시 부른다', async () => {
    build({ inboundQuarantine: { store } });
    onUserPreference.mockRejectedValueOnce(new Error('db down'));
    const old = Math.floor((Date.now() - 2 * HOUR) / 1000);
    await expect(service.handleWhatsAppCloudWebhook(payloadOf(prefChange('stop', old)))).resolves.toBeUndefined();

    expect(store).toHaveBeenCalledTimes(1);
    const item = store.mock.calls[0][0];
    expect(item).toMatchObject({ source: 'whatsapp_cloud', kind: 'user_preference', externalId: null });

    await service.replayQuarantinedEvent({ source: item.source, payload: item.payload });
    expect(onUserPreference).toHaveBeenCalledTimes(2);
    expect(onUserPreference.mock.calls[1][0]).toEqual(onUserPreference.mock.calls[0][0]);
  });

  it('경계: 훅을 등록하지 않으면 경고만 남기고 200 — 같은 요청의 메시지는 그대로 저장', async () => {
    build({ onUserPreference: undefined });
    await expect(
      service.handleWhatsAppCloudWebhook(payloadOf(messageChange, prefChange('stop'), prefChange('resume'))),
    ).resolves.toBeUndefined();

    expect(messageRepository.create).toHaveBeenCalledTimes(1);
    const warned = warnSpy.mock.calls.map((c) => String(c[0])).join('\n');
    expect(warned).toContain('마케팅 수신 설정 웹훅 2건');
    expect(warned).toContain('onUserPreference');
  });

  it('경계: 수신 설정 웹훅이 없으면 훅도 경고도 없다', async () => {
    await service.handleWhatsAppCloudWebhook(payloadOf(messageChange));
    expect(onUserPreference).not.toHaveBeenCalled();
    expect(warnSpy.mock.calls.map((c) => String(c[0])).join('\n')).not.toContain('수신 설정');
  });
});
