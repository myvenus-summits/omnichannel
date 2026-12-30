import { inspect } from 'node:util';
import { InstagramAdapter } from './instagram.adapter';
import type { OmnichannelModuleOptions } from '../interfaces';

// Mock global fetch
const mockFetch = jest.fn();
global.fetch = mockFetch;

describe('InstagramAdapter', () => {
  let adapter: InstagramAdapter;
  const mockOptions: OmnichannelModuleOptions = {
    twilio: {
      accountSid: '',
      authToken: '',
      conversationsServiceSid: '',
      whatsappNumber: '',
    },
    meta: {
      accessToken: 'EAAG_test_access_token',
      appSecret: 'app_secret_123',
      webhookVerifyToken: 'my_verify_token',
      pageId: 'PAGE123',
      instagramBusinessAccountId: 'IG_BIZ_123',
    },
  };

  beforeEach(() => {
    jest.clearAllMocks();
    adapter = new InstagramAdapter(mockOptions);
  });

  describe('constructor', () => {
    it('should initialize with Meta credentials', () => {
      expect(adapter.channel).toBe('instagram');
    });

    it('should handle missing credentials gracefully', () => {
      const adapterNoCredentials = new InstagramAdapter(undefined);
      expect(adapterNoCredentials.channel).toBe('instagram');
    });
  });

  describe('sendMessage', () => {
    it('should send a text message successfully', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          recipient_id: '12345',
          message_id: 'm_ABC123',
        }),
      });

      const result = await adapter.sendMessage('12345', {
        type: 'text',
        text: 'Hello Instagram!',
      });

      expect(result.success).toBe(true);
      expect(result.channelMessageId).toBe('m_ABC123');
      expect(mockFetch).toHaveBeenCalledWith(
        'https://graph.instagram.com/v24.0/IG_BIZ_123/messages',
        expect.objectContaining({
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer EAAG_test_access_token',
          },
          body: JSON.stringify({
            recipient: { id: '12345' },
            message: { text: 'Hello Instagram!' },
          }),
        }),
      );
    });

    it('should send an image message successfully', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          recipient_id: '12345',
          message_id: 'm_IMG123',
        }),
      });

      const result = await adapter.sendMessage('12345', {
        type: 'image',
        mediaUrl: 'https://example.com/image.jpg',
      });

      expect(result.success).toBe(true);
      expect(mockFetch).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          body: JSON.stringify({
            recipient: { id: '12345' },
            message: {
              attachment: {
                type: 'image',
                payload: {
                  url: 'https://example.com/image.jpg',
                  is_reusable: true,
                },
              },
            },
          }),
        }),
      );
    });

    it('should handle API error response', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: false,
        json: async () => ({
          error: {
            message: 'Invalid recipient',
            type: 'OAuthException',
            code: 100,
          },
        }),
      });

      const result = await adapter.sendMessage('invalid_id', {
        type: 'text',
        text: 'Hello',
      });

      expect(result.success).toBe(false);
      expect(result.error).toBe('Invalid recipient');
    });

    it('should handle network error', async () => {
      mockFetch.mockRejectedValueOnce(new Error('Network error'));

      const result = await adapter.sendMessage('12345', {
        type: 'text',
        text: 'Hello',
      });

      expect(result.success).toBe(false);
      expect(result.error).toBe('Network error');
    });

    it('should return error when access token not configured', async () => {
      const adapterNoToken = new InstagramAdapter(undefined);

      const result = await adapterNoToken.sendMessage('12345', {
        type: 'text',
        text: 'Hello',
      });

      expect(result.success).toBe(false);
      expect(result.error).toBe('Instagram access token not configured');
    });
  });

  describe('sendTemplateMessage', () => {
    it('should send a template message successfully', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          recipient_id: '12345',
          message_id: 'm_TEMPLATE123',
        }),
      });

      const result = await adapter.sendTemplateMessage('12345', 'welcome', {
        title: 'Welcome!',
        subtitle: 'Thanks for contacting us',
      });

      expect(result.success).toBe(true);
      expect(result.channelMessageId).toBe('m_TEMPLATE123');
    });

    it('should handle template send error', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: false,
        json: async () => ({
          error: {
            message: 'Template not found',
            type: 'OAuthException',
            code: 100,
          },
        }),
      });

      const result = await adapter.sendTemplateMessage('12345', 'invalid_template', {});

      expect(result.success).toBe(false);
      expect(result.error).toBe('Template not found');
    });
  });

  describe('parseWebhookPayload', () => {
    it('should parse inbound message event', () => {
      const payload = {
        object: 'instagram',
        entry: [
          {
            id: 'PAGE123',
            time: 1706608800000,
            messaging: [
              {
                sender: { id: 'USER456' },
                recipient: { id: 'PAGE123' },
                timestamp: 1706608800000,
                message: {
                  mid: 'm_ABC123',
                  text: 'Hello from user',
                },
              },
            ],
          },
        ],
      };

      const result = adapter.parseWebhookPayload(payload);

      expect(result).not.toBeNull();
      expect(result?.type).toBe('message');
      expect(result?.channelConversationId).toBe('instagram:USER456');
      expect(result?.message?.channelMessageId).toBe('m_ABC123');
      expect(result?.message?.contentText).toBe('Hello from user');
      expect(result?.message?.direction).toBe('inbound');
    });

    it('should parse message with image attachment', () => {
      const payload = {
        object: 'instagram',
        entry: [
          {
            id: 'PAGE123',
            time: 1706608800000,
            messaging: [
              {
                sender: { id: 'USER456' },
                recipient: { id: 'PAGE123' },
                timestamp: 1706608800000,
                message: {
                  mid: 'm_IMG123',
                  attachments: [
                    {
                      type: 'image',
                      payload: {
                        url: 'https://cdn.instagram.com/image.jpg',
                      },
                    },
                  ],
                },
              },
            ],
          },
        ],
      };

      const result = adapter.parseWebhookPayload(payload);

      expect(result?.message?.contentType).toBe('image');
      expect(result?.message?.contentMediaUrl).toBe('https://cdn.instagram.com/image.jpg');
    });

    it('should capture Meta ad referral into message metadata', () => {
      const payload = {
        object: 'instagram',
        entry: [
          {
            id: 'PAGE123',
            time: 1706608800000,
            messaging: [
              {
                sender: { id: 'USER456' },
                recipient: { id: 'PAGE123' },
                timestamp: 1706608800000,
                message: {
                  mid: 'm_AD123',
                  text: 'Hi, I saw your ad',
                  referral: {
                    ref: 'my-ad-ref',
                    ad_id: '120209000000000',
                    source: 'ADS',
                    type: 'OPEN_THREAD',
                    ads_context_data: {
                      ad_title: 'Glow up at MyVenus',
                      photo_url: 'https://cdn.instagram.com/ad-media.jpg',
                      post_id: '17890000000000000',
                    },
                  },
                },
              },
            ],
          },
        ],
      };

      const result = adapter.parseWebhookPayload(payload);

      expect(result?.type).toBe('message');
      expect(result?.message?.direction).toBe('inbound');
      const referral = result?.message?.metadata?.referral as
        | Record<string, string>
        | undefined;
      expect(referral).toBeDefined();
      expect(referral?.sourceId).toBe('120209000000000');
      expect(referral?.sourceType).toBe('ADS');
      expect(referral?.sourceUrl).toBe('my-ad-ref');
      expect(referral?.headline).toBe('Glow up at MyVenus');
      expect(referral?.mediaUrl).toBe('https://cdn.instagram.com/ad-media.jpg');
    });

    it('should not attach referral metadata for organic (non-ad) messages', () => {
      const payload = {
        object: 'instagram',
        entry: [
          {
            id: 'PAGE123',
            time: 1706608800000,
            messaging: [
              {
                sender: { id: 'USER456' },
                recipient: { id: 'PAGE123' },
                timestamp: 1706608800000,
                message: {
                  mid: 'm_ORGANIC',
                  text: 'Just a normal message',
                },
              },
            ],
          },
        ],
      };

      const result = adapter.parseWebhookPayload(payload);

      expect(result?.type).toBe('message');
      expect(result?.message?.metadata).toBeDefined();
      expect(result?.message?.metadata).not.toHaveProperty('referral');
    });

    it('should parse delivery event', () => {
      const payload = {
        object: 'instagram',
        entry: [
          {
            id: 'PAGE123',
            time: 1706608800000,
            messaging: [
              {
                sender: { id: 'USER456' },
                recipient: { id: 'PAGE123' },
                timestamp: 1706608800000,
                delivery: {
                  mids: ['m_ABC123'],
                  watermark: 1706608800000,
                },
              },
            ],
          },
        ],
      };

      const result = adapter.parseWebhookPayload(payload);

      expect(result?.type).toBe('status_update');
      expect(result?.channelConversationId).toBe('instagram:USER456');
      expect(result?.status?.status).toBe('delivered');
      expect(result?.status?.messageId).toBe('m_ABC123');
    });

    it('should parse read event', () => {
      const payload = {
        object: 'instagram',
        entry: [
          {
            id: 'PAGE123',
            time: 1706608800000,
            messaging: [
              {
                sender: { id: 'USER456' },
                recipient: { id: 'PAGE123' },
                timestamp: 1706608800000,
                read: {
                  watermark: 1706608800000,
                },
              },
            ],
          },
        ],
      };

      const result = adapter.parseWebhookPayload(payload);

      expect(result?.type).toBe('status_update');
      expect(result?.channelConversationId).toBe('instagram:USER456');
      expect(result?.status?.status).toBe('read');
    });

    it('should parse echo message (outbound)', () => {
      const payload = {
        object: 'instagram',
        entry: [
          {
            id: 'PAGE123',
            time: 1706608800000,
            messaging: [
              {
                sender: { id: 'PAGE123' },
                recipient: { id: 'USER456' },
                timestamp: 1706608800000,
                message: {
                  mid: 'm_ECHO123',
                  text: 'Hello from business',
                  is_echo: true,
                },
              },
            ],
          },
        ],
      };

      const result = adapter.parseWebhookPayload(payload);

      expect(result?.channelConversationId).toBe('instagram:USER456');
      expect(result?.message?.direction).toBe('outbound');
      expect(result?.message?.metadata?.isEcho).toBe(true);
    });

    it('should skip deleted messages', () => {
      const payload = {
        object: 'instagram',
        entry: [
          {
            id: 'PAGE123',
            time: 1706608800000,
            messaging: [
              {
                sender: { id: 'USER456' },
                recipient: { id: 'PAGE123' },
                timestamp: 1706608800000,
                message: {
                  mid: 'm_DELETED123',
                  text: 'Deleted message',
                  is_deleted: true,
                },
              },
            ],
          },
        ],
      };

      const result = adapter.parseWebhookPayload(payload);

      expect(result).toBeNull();
    });

    it('should parse quick reply message', () => {
      const payload = {
        object: 'instagram',
        entry: [
          {
            id: 'PAGE123',
            time: 1706608800000,
            messaging: [
              {
                sender: { id: 'USER456' },
                recipient: { id: 'PAGE123' },
                timestamp: 1706608800000,
                message: {
                  mid: 'm_QR123',
                  text: 'Yes',
                  quick_reply: {
                    payload: 'CONFIRM_YES',
                  },
                },
              },
            ],
          },
        ],
      };

      const result = adapter.parseWebhookPayload(payload);

      expect(result?.message?.metadata?.isQuickReply).toBe(true);
      expect(result?.message?.metadata?.quickReplyPayload).toBe('CONFIRM_YES');
    });

    it('should return null for non-instagram webhook', () => {
      const payload = {
        object: 'page',
        entry: [],
      };

      const result = adapter.parseWebhookPayload(payload);

      expect(result).toBeNull();
    });

    it('should return null for empty messaging array', () => {
      const payload = {
        object: 'instagram',
        entry: [
          {
            id: 'PAGE123',
            time: 1706608800000,
            messaging: [],
          },
        ],
      };

      const result = adapter.parseWebhookPayload(payload);

      expect(result).toBeNull();
    });

    it('should return null for invalid payload', () => {
      const result = adapter.parseWebhookPayload(null);
      expect(result).toBeNull();
    });
  });

  describe('fetchMessages', () => {
    it('should fetch messages from conversation', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          data: [
            {
              id: 'conv123',
              messages: {
                data: [
                  {
                    id: 'm_123',
                    message: 'Hello',
                    from: { id: 'user1', username: 'john_doe' },
                    to: { data: [{ id: 'page1' }] },
                    created_time: '2024-01-30T10:00:00Z',
                  },
                ],
              },
            },
          ],
        }),
      });

      const messages = await adapter.fetchMessages('conv123', { limit: 25 });

      expect(messages).toHaveLength(1);
      expect(messages[0].channelMessageId).toBe('m_123');
      expect(messages[0].senderName).toBe('john_doe');
    });

    it('should return empty array on error', async () => {
      mockFetch.mockRejectedValueOnce(new Error('API Error'));

      const messages = await adapter.fetchMessages('conv123');

      expect(messages).toEqual([]);
    });

    it('should return empty array when access token not configured', async () => {
      const adapterNoToken = new InstagramAdapter(undefined);

      const messages = await adapterNoToken.fetchMessages('conv123');

      expect(messages).toEqual([]);
    });

    it('should handle API error response', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 401,
      });

      const messages = await adapter.fetchMessages('conv123');

      expect(messages).toEqual([]);
    });
  });

  describe('fetchUserProfile', () => {
    it('두 조회 모두 시간 제한을 걸고, 실패 로그에 사용자 id 를 그대로 남기지 않는다', async () => {
      const { Logger } = await import('@nestjs/common');
      const warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      mockFetch
        .mockResolvedValueOnce({ ok: false, status: 400, text: async () => 'nope' })
        .mockResolvedValueOnce({ ok: false, status: 400, text: async () => 'nope' });

      await expect(adapter.fetchUserProfile('17841400000004321')).resolves.toBeNull();

      expect(mockFetch).toHaveBeenCalledTimes(2);
      for (const call of mockFetch.mock.calls) {
        expect(call[1].signal).toBeInstanceOf(AbortSignal);
      }
      expect(JSON.stringify(warnSpy.mock.calls)).not.toContain('17841400000004321');
      warnSpy.mockRestore();
    });

    describe('채널 토큰의 만료일 (MW-401)', () => {
      const USER = '17841400000004321';
      const NOW = new Date('2026-12-30T00:00:00Z').getTime();
      const channel = (accessToken: string, accessTokenExpiresAt?: Date | null) => ({
        meta: { appId: '', appSecret: '', webhookVerifyToken: '', accessToken, accessTokenExpiresAt },
      });
      const usedTokens = () => mockFetch.mock.calls.map((c) => c[1].headers.Authorization);

      beforeEach(() => {
        jest.spyOn(Date, 'now').mockReturnValue(NOW);
        mockFetch.mockResolvedValue({ ok: true, json: async () => ({ id: USER, username: 'qa' }) });
      });
      afterEach(() => {
        jest.restoreAllMocks();
        mockFetch.mockReset();
      });

      it.each([
        ['한참 지남', new Date(NOW - 85 * 86_400_000)],
        ['바로 지금', new Date(NOW)],
      ])('만료됐으면(%s) Meta 를 부르지 않고 null', async (_label, expiresAt) => {
        await expect(adapter.fetchUserProfile(USER, channel('channel-token', expiresAt))).resolves.toBeNull();
        expect(mockFetch).not.toHaveBeenCalled();
      });

      it.each([
        ['1ms 남음', new Date(NOW + 1)],
        ['null', null],
        ['없음', undefined],
      ])('만료 전이거나 모르면(%s) 그 채널 토큰으로 조회한다', async (_label, expiresAt) => {
        await expect(adapter.fetchUserProfile(USER, channel('channel-token', expiresAt))).resolves.toMatchObject({ username: 'qa' });
        expect(usedTokens()).toEqual(['Bearer channel-token']);
      });

      it('채널 토큰이 비어 기본 토큰을 쓰면 채널의 만료일은 보지 않는다', async () => {
        await expect(adapter.fetchUserProfile(USER, channel('', new Date(NOW - 1)))).resolves.toMatchObject({ username: 'qa' });
        expect(mockFetch).toHaveBeenCalledTimes(1);
        expect(usedTokens()).not.toContain('Bearer ');
      });

      it('발송은 만료일과 무관하게 부른다 — 실패가 직원에게 보여야 한다', async () => {
        mockFetch.mockResolvedValue({ ok: false, status: 401, text: async () => 'Session has expired', json: async () => ({ error: { message: 'Session has expired' } }) });
        const sent = await adapter.sendMessage(USER, { type: 'text', text: 'hai' }, channel('channel-token', new Date(NOW - 1)));
        expect(mockFetch).toHaveBeenCalledTimes(1);
        expect(sent.success).toBe(false);
      });
    });

    describe('로그에 고객 id · 사용자 이름을 남기지 않는다 (MD-772)', () => {
      const USER = '17841400000004321';
      const MASKED = '*************4321';
      let spies: jest.SpyInstance[];
      // Nest 는 객체 인자를 펼쳐 찍는다 — String() 으로 모으면 '[object Object]' 라 안을 못 본다.
      const logged = () => spies.flatMap((s) => s.mock.calls.map((c) => c.map((a: unknown) => (typeof a === 'string' ? a : inspect(a))).join(' '))).join('\n');
      const expectMasked = (marker: string) => {
        expect(logged()).toContain(marker);
        expect(logged()).toContain(MASKED);
        for (const secret of [USER, 'budi.santoso', 'Budi Santoso']) expect(logged()).not.toContain(secret);
      };
      // Graph 오류 본문은 요청한 id 를 되돌려 적는다.
      const graphError = { error: { message: `Object with ID '${USER}' does not exist`, code: 100, error_subcode: 2534022 } };
      const lookupFailed = { ok: false, status: 400, text: async () => JSON.stringify(graphError), json: async () => graphError };

      beforeEach(async () => {
        const { Logger } = await import('@nestjs/common');
        spies = (['log', 'warn', 'error', 'debug'] as const).map((level) =>
          jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined),
        );
      });
      afterEach(() => spies.forEach((s) => s.mockRestore()));

      it('직접 조회 성공 — 돌려주는 프로필은 그대로', async () => {
        mockFetch.mockResolvedValueOnce({
          ok: true,
          json: async () => ({ id: USER, username: 'budi.santoso', name: 'Budi Santoso' }),
        });
        await expect(adapter.fetchUserProfile(USER)).resolves.toMatchObject({ id: USER, username: 'budi.santoso', name: 'Budi Santoso' });
        expectMasked('Fetched Instagram profile for');
      });

      it('대화 참가자 조회 성공', async () => {
        mockFetch.mockResolvedValueOnce(lookupFailed).mockResolvedValueOnce({
          ok: true,
          json: async () => ({ data: [{ participants: { data: [{ id: USER, username: 'budi.santoso' }] } }] }),
        });
        await expect(adapter.fetchUserProfile(USER)).resolves.toMatchObject({ id: USER, username: 'budi.santoso' });
        expectMasked('via conversations API');
      });

      it('참가자 없음 · 조회 예외', async () => {
        mockFetch.mockResolvedValueOnce(lookupFailed).mockResolvedValueOnce({ ok: true, json: async () => ({ data: [] }) });
        await expect(adapter.fetchUserProfile(USER)).resolves.toBeNull();
        expectMasked(`no matching participant found for ${MASKED}`);

        mockFetch.mockResolvedValueOnce(lookupFailed).mockRejectedValueOnce(new Error('timeout'));
        await expect(adapter.fetchUserProfile(USER)).resolves.toBeNull();
        expectMasked(`Conversation participant lookup error for ${MASKED}`);
      });

      it('조회 실패 — 오류 본문의 id 도 가리고 오류 코드는 남긴다', async () => {
        mockFetch.mockResolvedValueOnce(lookupFailed).mockResolvedValueOnce(lookupFailed);
        await expect(adapter.fetchUserProfile(USER)).resolves.toBeNull();
        expectMasked('Direct profile lookup failed');
        expectMasked('Conversation participant lookup failed');
        expect(logged()).toContain('"error_subcode":2534022');
      });

      it('발송 · 템플릿 실패 — 돌려주는 오류는 그대로', async () => {
        mockFetch.mockResolvedValueOnce(lookupFailed).mockResolvedValueOnce(lookupFailed);
        const sent = await adapter.sendMessage(USER, { type: 'text', text: 'hai' });
        expect(sent.error).toContain(USER);
        expectMasked('Instagram API error');
        await adapter.sendTemplateMessage(USER, 'tpl', {});
        expectMasked('Instagram template API error');
        expect(logged()).toContain('2534022');
      });

      it('광고 유입 · 수신 동의 이벤트의 sender', () => {
        const eventOf = (extra: Record<string, unknown>) => ({
          object: 'instagram',
          entry: [{ id: 'IG_BIZ_123', time: 1, messaging: [{ sender: { id: USER }, recipient: { id: 'IG_BIZ_123' }, timestamp: 1, ...extra }] }],
        });
        expect(adapter.parseWebhookPayload(eventOf({ referral: { ad_id: '120', source: 'ADS', type: 'OPEN_THREAD' } }))).toBeNull();
        expectMasked(`standalone ad referral: ad_id=120, sender=${MASKED}`);
        expect(adapter.parseWebhookPayload(eventOf({ optin: { type: 'notification_messages' } }))).toBeNull();
        expectMasked(`optin event: type=notification_messages, sender=${MASKED}`);
      });
    });
  });

  describe('verifyWebhook', () => {
    it('should return true for valid verify token', () => {
      const result = adapter.verifyWebhook('my_verify_token');
      expect(result).toBe(true);
    });

    it('should return false for invalid verify token', () => {
      const result = adapter.verifyWebhook('wrong_token');
      expect(result).toBe(false);
    });
  });
});

describe('InstagramAdapter.parseWebhookEvents — 묶인 요청 (AXRND-188 3차 ③)', () => {
  const adapter = new InstagramAdapter({
    meta: { accessToken: 't', appSecret: 's', webhookVerifyToken: 'v', pageId: 'PAGE123', instagramBusinessAccountId: 'IG_BIZ_123' },
  } as OmnichannelModuleOptions);

  const dm = (mid: string, sender: string, timestamp = 1706608800000) => ({
    sender: { id: sender },
    recipient: { id: 'IG_BIZ_123' },
    timestamp,
    message: { mid, text: `hi ${mid}` },
  });

  const batch = {
    object: 'instagram',
    entry: [
      { id: 'IG_BIZ_123', time: 1706608800100, messaging: [dm('m_1', 'USER1'), dm('m_2', 'USER2', 1706608801000)] },
      { id: 'IG_BIZ_123', time: 1706608800200, messaging: [dm('m_3', 'USER3', 1706608802000)] },
    ],
  };

  it('한 요청의 entry · messaging 을 전부 순서대로 돌려준다 — 예전 parseWebhookPayload 는 첫 건만 읽었다', () => {
    const { events } = adapter.parseWebhookEvents(batch);
    expect(events.map((e) => e.event.message?.channelMessageId)).toEqual(['m_1', 'm_2', 'm_3']);
    expect(adapter.parseWebhookPayload(batch)?.message?.channelMessageId).toBe('m_1');
  });

  it('시각은 밀리초 timestamp 그대로', () => {
    const { events } = adapter.parseWebhookEvents(batch);
    expect(events[1].occurredAt).toEqual(new Date(1706608801000));
  });

  it('source 는 그 이벤트 하나만 담은 같은 모양 — 다시 읽으면 같은 이벤트가 나온다', () => {
    const { events } = adapter.parseWebhookEvents(batch);
    const source = events[1].source as { entry: Array<{ id: string; time: number; messaging: unknown[] }> };
    expect(source.entry).toHaveLength(1);
    expect(source.entry[0].id).toBe('IG_BIZ_123');
    expect(source.entry[0].time).toBe(1706608800100);
    expect(source.entry[0].messaging).toEqual([dm('m_2', 'USER2', 1706608801000)]);
    const again = adapter.parseWebhookEvents(source).events;
    expect(again).toHaveLength(1);
    expect(again[0].event).toEqual(events[1].event);
  });

  it('한 이벤트를 읽다 터지면 그 이벤트만 건너뛰고 나머지는 돌려준다', () => {
    const broken = { message: { mid: 'm_bad', text: 'no sender' }, timestamp: 1706608800000 };
    const { events } = adapter.parseWebhookEvents({
      object: 'instagram',
      entry: [{ id: 'IG_BIZ_123', time: 1, messaging: [dm('m_1', 'USER1'), broken, dm('m_3', 'USER3')] }],
    });
    expect(events.map((e) => e.event.message?.channelMessageId)).toEqual(['m_1', 'm_3']);
  });

  it('API 로 보낸 echo 는 지금처럼 건너뛴다', () => {
    const echo = { ...dm('m_echo', 'IG_BIZ_123'), message: { mid: 'm_echo', text: 'x', is_echo: true, app_id: 123 } };
    expect(adapter.parseWebhookEvents({ object: 'instagram', entry: [{ id: 'IG_BIZ_123', time: 1, messaging: [echo] }] }).events).toEqual([]);
  });

  it.each([
    ['Instagram 이 아니다', { object: 'page', entry: [] }],
    ['entry 가 배열이 아니다', { object: 'instagram', entry: null }],
    ['null', null],
    ['messaging 이 비었다', { object: 'instagram', entry: [{ id: 'X', time: 1, messaging: [] }] }],
  ])('%s → 빈 목록', (_name, payload) => {
    expect(adapter.parseWebhookEvents(payload).events).toEqual([]);
  });

  it('timestamp 가 없으면 occurredAt 은 null', () => {
    const { events } = adapter.parseWebhookEvents({
      object: 'instagram',
      entry: [{ id: 'IG_BIZ_123', time: 1, messaging: [{ ...dm('m_1', 'USER1'), timestamp: undefined }] }],
    });
    expect(events[0].occurredAt).toBeNull();
  });
});
