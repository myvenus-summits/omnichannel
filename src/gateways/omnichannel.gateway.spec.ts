import { Logger } from '@nestjs/common';
import type { Server } from 'socket.io';
import type { IConversation, IMessage } from '../interfaces';
import { OmnichannelGateway } from './omnichannel.gateway';

const PHONE = '12025550142';
const NAME = 'Budi Santoso';
const TEXT = 'Halo dok, saya mau konfirmasi jadwal besok 🙏';
/** 실물과 같은 모양 — base64 안에 고객 번호가 들어 있다. */
const WAMID = `wamid.${Buffer.concat([
  Buffer.from([0x1d, 0x0b]),
  Buffer.from(PHONE),
  Buffer.from([0x15, 0x02, 0x00, 0x11, 0x18, 0x12]),
  Buffer.from('3EB0A1B2C3D4E5F6A7'),
  Buffer.from([0x00]),
]).toString('base64')}`;

const message = {
  id: 34,
  conversationId: 12,
  channelMessageId: WAMID,
  direction: 'inbound',
  senderName: NAME,
  senderUserId: null,
  contentType: 'text',
  contentText: TEXT,
  contentMediaUrl: 'https://cdn.example.com/media/ktp.jpg',
  status: 'delivered',
  createdAt: new Date('2026-12-29T00:00:00Z'),
} as unknown as IMessage;

const conversation = {
  id: 12,
  channel: 'whatsapp',
  contactIdentifier: `whatsapp:+${PHONE}`,
  contactName: NAME,
  status: 'open',
  lastMessageAt: new Date('2026-12-29T00:00:00Z'),
  lastMessagePreview: TEXT,
  lastInboundAt: new Date('2026-12-29T00:00:00Z'),
  unreadCount: 1,
} as unknown as IConversation;

describe('OmnichannelGateway 로그 (MD-772)', () => {
  let logSpy: jest.SpyInstance;
  let emit: jest.Mock;
  let gateway: OmnichannelGateway;

  const logged = () => logSpy.mock.calls.map((c) => c.map(String).join(' ')).join('\n');
  const expectNoPersonalData = () => {
    // 로그가 아예 없어서 통과하는 일이 없게 한다.
    expect(logSpy).toHaveBeenCalledTimes(1);
    for (const secret of [PHONE, NAME, TEXT, WAMID, 'cdn.example.com']) {
      expect(logged()).not.toContain(secret);
    }
  };

  beforeEach(() => {
    logSpy = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    emit = jest.fn();
    gateway = new OmnichannelGateway();
    gateway.server = { emit } as unknown as Server;
  });

  afterEach(() => jest.restoreAllMocks());

  it('새 메시지 — 로그는 이벤트 이름 · 내부 메시지 id 만, 소켓에는 본문까지 그대로', () => {
    gateway.emitNewMessage(12, message);

    expectNoPersonalData();
    expect(logged()).toContain('conversation:12:message');
    expect(logged()).toContain('34');

    const payload = {
      conversationId: 12,
      message: {
        id: 34,
        conversationId: 12,
        channelMessageId: WAMID,
        direction: 'inbound',
        senderName: NAME,
        senderUserId: null,
        contentType: 'text',
        contentText: TEXT,
        contentMediaUrl: 'https://cdn.example.com/media/ktp.jpg',
        status: 'delivered',
        createdAt: new Date('2026-12-29T00:00:00Z'),
      },
    };
    expect(emit.mock.calls).toEqual([
      ['conversation:12:message', payload],
      ['new_message', payload],
    ]);
  });

  it('대화 갱신 — 로그는 대화 id 만, 소켓에는 번호 · 이름 · 미리보기 그대로', () => {
    gateway.emitConversationUpdate(conversation);

    expectNoPersonalData();
    expect(logged()).toContain('conversation:update');
    expect(logged()).toContain('12');
    expect(emit.mock.calls).toEqual([
      [
        'conversation:update',
        {
          id: 12,
          channel: 'whatsapp',
          contactIdentifier: `whatsapp:+${PHONE}`,
          contactName: NAME,
          status: 'open',
          lastMessageAt: new Date('2026-12-29T00:00:00Z'),
          lastMessagePreview: TEXT,
          lastInboundAt: new Date('2026-12-29T00:00:00Z'),
          unreadCount: 1,
          clinicId: null,
          assignedUserId: null,
          channelConfigId: null,
          channelConfigDisplayName: null,
          channelConfigRegion: null,
          lastMessageDirection: null,
        },
      ],
    ]);
  });

  it('리액션 — 누른 사람(번호)은 로그에 남기지 않고 소켓에는 그대로', () => {
    const data = { messageId: 34, emoji: '👍', action: 'react' as const, reactedBy: `whatsapp:+${PHONE}` };
    gateway.emitMessageReaction(12, data);

    expectNoPersonalData();
    expect(logged()).toContain('message:reaction');
    expect(emit.mock.calls).toEqual([['message:reaction', { conversationId: 12, ...data }]]);
  });

  it('리액션 대상이 공급사 id(wamid)로 와도 전체를 남기지 않는다', () => {
    gateway.emitMessageReaction('12', { messageId: WAMID, emoji: '', action: 'unreact', reactedBy: PHONE });
    expectNoPersonalData();
  });

  it('상태 변경 — wamid 는 끝자리만, 상태는 남긴다. 소켓에는 전체 id', () => {
    gateway.emitMessageStatusUpdate(12, WAMID, 'read');

    expectNoPersonalData();
    expect(logged()).toContain('conversation:12:message:status');
    expect(logged()).toContain('read');
    expect(logged()).toContain(WAMID.slice(-12));

    const payload = { conversationId: 12, channelMessageId: WAMID, status: 'read' };
    expect(emit.mock.calls).toEqual([
      ['conversation:12:message:status', payload],
      ['message:status', payload],
    ]);
  });

  it('실패 상태 — 오류 코드는 남기고 공급사 오류 문구(번호가 실릴 수 있다)는 남기지 않는다', () => {
    const errorMessage = `Message to +${PHONE} failed`;
    gateway.emitMessageStatusUpdate(12, 'SM00000000000000000000000000000001', 'failed', { errorCode: 63049, errorMessage });

    expectNoPersonalData();
    expect(logged()).toContain('SM00000000000000000000000000000001');
    expect(logged()).toContain('63049');
    expect(emit.mock.calls[0][1]).toEqual({
      conversationId: 12,
      channelMessageId: 'SM00000000000000000000000000000001',
      status: 'failed',
      errorCode: 63049,
      errorMessage,
    });
  });
});
