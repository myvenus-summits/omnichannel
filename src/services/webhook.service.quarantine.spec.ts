import { Logger } from '@nestjs/common';
import {
  WebhookService,
  INBOUND_HOOK_METADATA_KEY,
  INBOUND_QUARANTINE_LOG_MARKER,
} from './webhook.service';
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
  QuarantinedInboundEvent,
} from '../interfaces';

/**
 * AXRND-188 3차 ③: 수신 영구 실패 격리 — 이벤트별 실행 · 나이 기준 격리 · replay. Cloud API + Instagram.
 * 번호는 북미 가상 대역(555-01xx)만 쓴다.
 */
const BUSINESS = '12125550100';
const CUSTOMER = '12025550142';
const CUSTOMER_ADDR = `whatsapp:+${CUSTOMER}`;
const HOUR = 60 * 60 * 1000;
const MIN = 60 * 1000;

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

/** 지금으로부터 ageMs 전의 Meta 초 단위 timestamp. */
const secondsAgo = (ageMs: number) => String(Math.floor((Date.now() - ageMs) / 1000));

const cloudMessage = (id: string, ageMs: number, body = 'halo') => ({
  from: CUSTOMER,
  id,
  timestamp: secondsAgo(ageMs),
  type: 'text',
  text: { body },
});

const cloudPayload = (messages: unknown[], extraChanges: unknown[] = []) => ({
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
            contacts: [{ profile: { name: 'Budi' }, wa_id: CUSTOMER }],
            messages,
          },
        },
        ...extraChanges,
      ],
    },
  ],
});

const igDm = (mid: string, ageMs: number) => ({
  sender: { id: 'USER1' },
  recipient: { id: 'IG_BIZ' },
  timestamp: Date.now() - ageMs,
  message: { mid, text: `hi ${mid}` },
});

const igPayload = (...messaging: unknown[]) => ({
  object: 'instagram',
  entry: [{ id: 'IG_BIZ', time: Date.now(), messaging }],
});

describe('WebhookService — 수신 영구 실패 격리 (AXRND-188 3차 ③)', () => {
  let conversationRepository: jest.Mocked<IConversationRepository>;
  let messageRepository: jest.Mocked<IMessageRepository>;
  let store: jest.Mock;
  let onInboundMessage: jest.Mock | undefined;
  let onTemplateEvent: jest.Mock | undefined;
  let errorSpy: jest.SpyInstance;
  let service: WebhookService;
  /** 이 id 들은 저장이 실패한다(독이 든 메시지). */
  const poisoned = new Set<string>();
  const stored = new Map<string, IMessage>();

  const build = (options: Partial<OmnichannelModuleOptions> = {}) => {
    const merged = {
      whatsappCloud: { accessToken: 'module-token' },
      meta: { accessToken: 'ig', instagramBusinessAccountId: 'IG_BIZ' },
      webhookChannelResolver: jest.fn().mockResolvedValue({
        channelConfigId: 7,
        clinicId: 3,
        tenantContext: {},
        whatsappProvider: 'meta_cloud',
        whatsappCloud: { phoneNumberId: 'PNID', accessToken: 'channel-token' },
      }),
      inboundQuarantine: { store },
      ...(onInboundMessage ? { onInboundMessage } : {}),
      ...(onTemplateEvent ? { onTemplateEvent } : {}),
      ...options,
    } as OmnichannelModuleOptions;
    const instagram = new InstagramAdapter(merged);
    jest.spyOn(instagram, 'fetchUserProfile').mockResolvedValue(null);
    service = new WebhookService(
      merged,
      conversationRepository,
      messageRepository,
      undefined,
      new WhatsAppAdapter({} as OmnichannelModuleOptions),
      instagram,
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
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    errorSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    poisoned.clear();
    stored.clear();
    onInboundMessage = undefined;
    onTemplateEvent = undefined;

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
        const input = data as IMessage;
        if (poisoned.has(input.channelMessageId)) {
          throw new Error(`value too long for column, customer ${CUSTOMER}`);
        }
        const saved = { ...input, id: 9100 + stored.size, createdAt: new Date() } as IMessage;
        stored.set(saved.channelMessageId, saved);
        return saved;
      }),
      updateStatus: jest.fn(),
      updateMetadata: jest.fn(async (id: number, patch: Record<string, unknown>) => {
        for (const m of stored.values()) if (m.id === id) m.metadata = { ...(m.metadata ?? {}), ...patch };
      }),
    };
    store = jest.fn().mockResolvedValue(undefined);
    build();
  });

  afterEach(() => jest.restoreAllMocks());

  const errors = () => errorSpy.mock.calls.map((c) => String(c[0])).join('\n');
  const lastItem = (): QuarantinedInboundEvent => store.mock.calls[store.mock.calls.length - 1][0];

  describe('이벤트별 실행 — 한 건이 실패해도 형제는 처리한다', () => {
    it('가운데가 실패하면 앞뒤는 저장하고, 끝에 첫 실패를 던진다(500)', async () => {
      build({ inboundQuarantine: undefined });
      poisoned.add('wamid.B');
      await expect(
        service.handleWhatsAppCloudWebhook(
          cloudPayload([cloudMessage('wamid.A', MIN), cloudMessage('wamid.B', MIN), cloudMessage('wamid.C', MIN)]),
        ),
      ).rejects.toThrow('value too long');
      expect([...stored.keys()]).toEqual(['wamid.A', 'wamid.C']);
    });

    it('실패가 둘이면 첫 실패를 던지고, 둘 다 로그에 남긴다(번호는 가림)', async () => {
      build({ inboundQuarantine: undefined });
      poisoned.add('wamid.A');
      poisoned.add('wamid.C');
      await expect(
        service.handleWhatsAppCloudWebhook(
          cloudPayload([cloudMessage('wamid.A', MIN), cloudMessage('wamid.B', MIN), cloudMessage('wamid.C', MIN)]),
        ),
      ).rejects.toThrow();
      expect(stored.has('wamid.B')).toBe(true);
      expect(errors().match(/웹훅 이벤트 처리 실패/g)).toHaveLength(2);
      expect(errors()).not.toContain(CUSTOMER);
    });
  });

  describe('나이 기준 격리 — WhatsApp Cloud', () => {
    it('1시간이 안 된 이벤트의 실패는 격리하지 않고 던진다(재전송으로 복구)', async () => {
      poisoned.add('wamid.Y');
      await expect(
        service.handleWhatsAppCloudWebhook(cloudPayload([cloudMessage('wamid.Y', 59 * MIN)])),
      ).rejects.toThrow();
      expect(store).not.toHaveBeenCalled();
    });

    it('1시간이 넘은 이벤트의 실패는 그 이벤트만 격리하고 200 — 형제는 저장', async () => {
      poisoned.add('wamid.OLD');
      await expect(
        service.handleWhatsAppCloudWebhook(
          cloudPayload([cloudMessage('wamid.OLD', 2 * HOUR, 'rahasia'), cloudMessage('wamid.OK', 2 * HOUR)]),
        ),
      ).resolves.toBeUndefined();

      expect(stored.has('wamid.OK')).toBe(true);
      expect(store).toHaveBeenCalledTimes(1);
      const item = lastItem();
      expect(item).toMatchObject({ source: 'whatsapp_cloud', kind: 'message', externalId: 'wamid.OLD' });
      expect(item.ageMs).toBeGreaterThanOrEqual(2 * HOUR - 2000);
      expect(item.quarantinedAt).toBeInstanceOf(Date);
      // 격리 원문은 그 메시지 하나만
      const messages = (item.payload as { entry: Array<{ changes: Array<{ value: { messages: Array<{ id: string }> } }> }> })
        .entry[0].changes[0].value.messages;
      expect(messages.map((m) => m.id)).toEqual(['wamid.OLD']);
      // 사유의 번호는 가린다
      expect(item.error).not.toContain(CUSTOMER);
    });

    it('격리하면 고정 표식으로 ERROR 를 남긴다 — 고객 번호 · 본문 · wamid 전체는 싣지 않는다', async () => {
      const wamid = 'wamid.HBgLMTIwMjU1NTAxNDIVAgARGBI5QTFDRUY1NTk3';
      poisoned.add(wamid);
      await service.handleWhatsAppCloudWebhook(cloudPayload([cloudMessage(wamid, 2 * HOUR, 'rahasia')]));
      const log = errors();
      expect(log).toContain(INBOUND_QUARANTINE_LOG_MARKER);
      expect(log).toContain('source=whatsapp_cloud kind=message');
      expect(log).not.toContain(wamid);
      expect(log).not.toContain(CUSTOMER);
      expect(log).not.toContain('rahasia');
    });

    it('오래된 것은 격리되고 젊은 실패가 남으면 그래도 던진다', async () => {
      poisoned.add('wamid.OLD');
      poisoned.add('wamid.NEW');
      await expect(
        service.handleWhatsAppCloudWebhook(
          cloudPayload([cloudMessage('wamid.OLD', 3 * HOUR), cloudMessage('wamid.NEW', MIN)]),
        ),
      ).rejects.toThrow();
      expect(store.mock.calls.map((c) => c[0].externalId)).toEqual(['wamid.OLD']);
    });

    it('격리 저장이 실패하면 격리하지 않은 것으로 보고 던진다(재전송)', async () => {
      poisoned.add('wamid.OLD');
      store.mockRejectedValueOnce(new Error('quarantine table missing'));
      await expect(
        service.handleWhatsAppCloudWebhook(cloudPayload([cloudMessage('wamid.OLD', 2 * HOUR)])),
      ).rejects.toThrow('value too long');
      expect(errors()).toContain('격리 저장 실패');
      expect(errors()).not.toContain(INBOUND_QUARANTINE_LOG_MARKER);
    });

    it('afterMs 를 바꾸면 그 기준을 쓴다', async () => {
      build({ inboundQuarantine: { store, afterMs: { whatsappCloud: 5 * MIN } } });
      poisoned.add('wamid.X');
      await expect(
        service.handleWhatsAppCloudWebhook(cloudPayload([cloudMessage('wamid.X', 6 * MIN)])),
      ).resolves.toBeUndefined();
      expect(store).toHaveBeenCalledTimes(1);
    });

    it('시각이 없으면 나이를 모르므로 격리하지 않는다(재전송)', async () => {
      poisoned.add('wamid.T');
      const message = { ...cloudMessage('wamid.T', 0), timestamp: undefined };
      await expect(service.handleWhatsAppCloudWebhook(cloudPayload([message]))).rejects.toThrow();
      expect(store).not.toHaveBeenCalled();
    });

    it('시각이 미래면(시계 차) 젊은 것으로 본다', async () => {
      poisoned.add('wamid.F');
      await expect(
        service.handleWhatsAppCloudWebhook(cloudPayload([cloudMessage('wamid.F', -HOUR)])),
      ).rejects.toThrow();
      expect(store).not.toHaveBeenCalled();
    });

    it('격리 설정이 없으면 오래돼도 던진다(1.15.0 과 같다)', async () => {
      build({ inboundQuarantine: undefined });
      poisoned.add('wamid.OLD');
      await expect(
        service.handleWhatsAppCloudWebhook(cloudPayload([cloudMessage('wamid.OLD', 5 * HOUR)])),
      ).rejects.toThrow();
    });

    it('템플릿 훅 실패도 오래되면 격리한다(kind template · 템플릿 id)', async () => {
      onTemplateEvent = jest.fn().mockRejectedValue(new Error('template sync down'));
      build();
      const payload = {
        object: 'whatsapp_business_account',
        entry: [
          {
            id: '102290129340398',
            time: Math.floor((Date.now() - 2 * HOUR) / 1000),
            changes: [
              {
                field: 'message_template_status_update',
                value: { event: 'PAUSED', message_template_id: 77, message_template_name: 'promo', message_template_language: 'en' },
              },
            ],
          },
        ],
      };
      await expect(service.handleWhatsAppCloudWebhook(payload)).resolves.toBeUndefined();
      expect(lastItem()).toMatchObject({ source: 'whatsapp_cloud', kind: 'template', externalId: '77' });
    });
  });

  describe('Instagram', () => {
    it('묶인 요청의 이벤트를 전부 저장한다 — 예전에는 첫 건만 처리했다', async () => {
      await service.handleMetaWebhook(igPayload(igDm('m_1', MIN), igDm('m_2', MIN)));
      expect([...stored.keys()]).toEqual(['m_1', 'm_2']);
    });

    it('10분이 넘은 실패는 격리하고 200 — 1시간 실패면 Meta 가 구독을 해제하므로 기준이 짧다', async () => {
      poisoned.add('m_old');
      await expect(service.handleMetaWebhook(igPayload(igDm('m_old', 11 * MIN), igDm('m_ok', 11 * MIN)))).resolves.toBeUndefined();
      expect(stored.has('m_ok')).toBe(true);
      expect(lastItem()).toMatchObject({ source: 'instagram', kind: 'message', externalId: 'm_old' });
      expect((lastItem().payload as { entry: Array<{ messaging: unknown[] }> }).entry[0].messaging).toHaveLength(1);
    });

    it('10분이 안 된 실패는 던진다(재전송)', async () => {
      poisoned.add('m_new');
      await expect(service.handleMetaWebhook(igPayload(igDm('m_new', 9 * MIN)))).rejects.toThrow();
      expect(store).not.toHaveBeenCalled();
    });

    it('Instagram 기준만 따로 바꿀 수 있다', async () => {
      build({ inboundQuarantine: { store, afterMs: { instagram: 2 * MIN } } });
      poisoned.add('m_x');
      await expect(service.handleMetaWebhook(igPayload(igDm('m_x', 3 * MIN)))).resolves.toBeUndefined();
      expect(store).toHaveBeenCalledTimes(1);
    });
  });

  describe('replayQuarantinedEvent', () => {
    it('원인을 고친 뒤 되살리면 저장된다', async () => {
      poisoned.add('wamid.OLD');
      await service.handleWhatsAppCloudWebhook(cloudPayload([cloudMessage('wamid.OLD', 2 * HOUR)]));
      const item = lastItem();
      poisoned.clear();

      await service.replayQuarantinedEvent({ source: item.source, payload: JSON.parse(JSON.stringify(item.payload)) });
      expect(stored.get('wamid.OLD')?.contentText).toBe('halo');
    });

    it('되살리기가 다시 실패하면 격리하지 않고 던진다 — 호스트는 격리 행을 남긴다', async () => {
      poisoned.add('wamid.OLD');
      await service.handleWhatsAppCloudWebhook(cloudPayload([cloudMessage('wamid.OLD', 2 * HOUR)]));
      const item = lastItem();
      store.mockClear();

      await expect(service.replayQuarantinedEvent(item)).rejects.toThrow('value too long');
      expect(store).not.toHaveBeenCalled();
    });

    it('이미 처리된 이벤트를 다시 되살려도 중복 저장하지 않는다', async () => {
      poisoned.add('wamid.OLD');
      await service.handleWhatsAppCloudWebhook(cloudPayload([cloudMessage('wamid.OLD', 2 * HOUR)]));
      const item = lastItem();
      poisoned.clear();
      await service.replayQuarantinedEvent(item);
      await service.replayQuarantinedEvent(item);
      expect(messageRepository.create).toHaveBeenCalledTimes(2); // 격리 전 실패 1 + 되살림 1
    });

    it('수신 훅이 실패해 격리된 메시지는 되살릴 때 훅만 다시 부른다(isRetry)', async () => {
      onInboundMessage = jest.fn().mockRejectedValueOnce(new Error('opt-out service down')).mockResolvedValue(undefined);
      build();
      await expect(
        service.handleWhatsAppCloudWebhook(cloudPayload([cloudMessage('wamid.H', 2 * HOUR)])),
      ).resolves.toBeUndefined();
      expect(stored.get('wamid.H')?.metadata?.[INBOUND_HOOK_METADATA_KEY]).toBe('pending');

      await service.replayQuarantinedEvent(lastItem());
      expect(onInboundMessage).toHaveBeenCalledTimes(2);
      expect(onInboundMessage.mock.calls[1][0].isRetry).toBe(true);
      expect(stored.get('wamid.H')?.metadata?.[INBOUND_HOOK_METADATA_KEY]).toBe('done');
      expect(messageRepository.create).toHaveBeenCalledTimes(1);
    });

    it('Instagram 격리분도 되살린다', async () => {
      poisoned.add('m_old');
      await service.handleMetaWebhook(igPayload(igDm('m_old', 11 * MIN)));
      poisoned.clear();
      await service.replayQuarantinedEvent(lastItem());
      expect(stored.has('m_old')).toBe(true);
    });

    it('모르는 출처면 던진다', async () => {
      await expect(
        service.replayQuarantinedEvent({ source: 'line' as never, payload: {} }),
      ).rejects.toThrow('모르는 격리 출처');
    });
  });
});
