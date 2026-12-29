// Mock Twilio - must be before import
const mockCreate = jest.fn();
const mockList = jest.fn();

jest.mock('twilio', () => {
  const mockTwilioClient = {
    messages: {
      create: mockCreate,
    },
    conversations: {
      v1: {
        conversations: jest.fn().mockReturnValue({
          messages: {
            list: mockList,
          },
        }),
      },
    },
  };

  // Mock ChatGrant constructor
  const MockChatGrant = jest.fn().mockImplementation(() => ({}));

  // Create AccessToken constructor with ChatGrant static property
  const MockAccessToken = jest.fn().mockImplementation(() => ({
    addGrant: jest.fn(),
    toJwt: jest.fn().mockReturnValue('mock-jwt-token'),
  }));
  (MockAccessToken as { ChatGrant: jest.Mock }).ChatGrant = MockChatGrant;

  return {
    Twilio: jest.fn().mockImplementation(() => mockTwilioClient),
    jwt: {
      AccessToken: MockAccessToken,
    },
  };
});

import { Logger } from '@nestjs/common';
import { WhatsAppAdapter } from './whatsapp.adapter';
import type { OmnichannelModuleOptions } from '../interfaces';

describe('WhatsAppAdapter', () => {
  let adapter: WhatsAppAdapter;
  const mockOptions: OmnichannelModuleOptions = {
    twilio: {
      accountSid: 'AC123456789',
      authToken: 'auth-token-123',
      conversationsServiceSid: 'IS123456789',
      whatsappNumber: '+14155551234',
      apiKeySid: 'SK123456789',
      apiKeySecret: 'api-key-secret',
    },
    meta: {
      accessToken: '',
      appSecret: '',
      webhookVerifyToken: '',
    },
  };

  beforeEach(() => {
    jest.clearAllMocks();
    adapter = new WhatsAppAdapter(mockOptions);
  });

  describe('constructor', () => {
    it('should initialize with Twilio credentials', () => {
      expect(adapter.channel).toBe('whatsapp');
    });

    it('should handle missing credentials gracefully', () => {
      const adapterNoCredentials = new WhatsAppAdapter(undefined);
      expect(adapterNoCredentials.channel).toBe('whatsapp');
    });
  });

  /**
   * 채널 설정이 들고 있는 자격증명이 실제로 쓰이는지 고정한다.
   *
   * 예전 구현은 `accountSid` 만 비교해서, 계정이 하나뿐인 구성(= 현재 운영)에서는
   * 조건이 항상 거짓이라 채널별 자격증명이 통째로 무시됐다. Auth Token 을 재발급하고
   * 채널 설정에 새 값을 넣어도 발송이 20003 으로 계속 죽었던 이유다.
   */
  describe('채널별 자격증명 override', () => {
    const send = (credentials?: Parameters<typeof adapter.sendMessage>[2]) =>
      adapter.sendMessage('+821012345678', { type: 'text', text: 'hi' }, credentials);

    beforeEach(() => mockCreate.mockResolvedValue({ sid: 'SM1' }));

    it('같은 계정이라도 authToken 이 다르면 새 클라이언트를 만든다', async () => {
      const { Twilio } = jest.requireMock('twilio') as { Twilio: jest.Mock };
      Twilio.mockClear();

      await send({
        twilio: {
          accountSid: 'AC123456789', // 기본값과 동일
          authToken: 'rotated-token', // 토큰만 교체
        },
      });

      expect(Twilio).toHaveBeenCalledWith('AC123456789', 'rotated-token');
    });

    it('자격증명이 기본값과 완전히 같으면 클라이언트를 새로 만들지 않는다', async () => {
      const { Twilio } = jest.requireMock('twilio') as { Twilio: jest.Mock };
      Twilio.mockClear();

      await send({
        twilio: { accountSid: 'AC123456789', authToken: 'auth-token-123' },
      });

      expect(Twilio).not.toHaveBeenCalled();
    });

    it('같은 자격증명으로 반복 발송해도 클라이언트를 한 번만 만든다', async () => {
      const { Twilio } = jest.requireMock('twilio') as { Twilio: jest.Mock };
      Twilio.mockClear();

      const creds = {
        twilio: { accountSid: 'AC999', authToken: 'tok-999' },
      };
      await send(creds);
      await send(creds);
      await send(creds);

      // 캐시가 없으면 발송 건마다 새 HTTP 에이전트가 생겨 keep-alive 가 깨진다.
      expect(Twilio).toHaveBeenCalledTimes(1);
    });

    it('override 에 authToken 이 없으면 기본 클라이언트를 쓴다', async () => {
      const { Twilio } = jest.requireMock('twilio') as { Twilio: jest.Mock };
      Twilio.mockClear();

      await send({ twilio: { accountSid: 'AC999' } as never });

      expect(Twilio).not.toHaveBeenCalled();
    });
  });

  describe('sendMessage', () => {
    it('should send a text message successfully', async () => {
      mockCreate.mockResolvedValueOnce({ sid: 'SM123456789' });

      const result = await adapter.sendMessage('+821012345678', {
        type: 'text',
        text: 'Hello, World!',
      });

      expect(result.success).toBe(true);
      expect(result.channelMessageId).toBe('SM123456789');
      expect(mockCreate).toHaveBeenCalledWith({
        from: 'whatsapp:+14155551234',
        to: 'whatsapp:+821012345678',
        body: 'Hello, World!',
      });
    });

    it('should send message with whatsapp: prefix already present', async () => {
      mockCreate.mockResolvedValueOnce({ sid: 'SM123456789' });

      await adapter.sendMessage('whatsapp:+821012345678', {
        type: 'text',
        text: 'Test',
      });

      expect(mockCreate).toHaveBeenCalledWith(
        expect.objectContaining({
          to: 'whatsapp:+821012345678',
        }),
      );
    });

    it('should send an image message successfully', async () => {
      mockCreate.mockResolvedValueOnce({ sid: 'SM987654321' });

      const result = await adapter.sendMessage('+821012345678', {
        type: 'image',
        mediaUrl: 'https://example.com/image.jpg',
        text: 'Check this out!',
      });

      expect(result.success).toBe(true);
      expect(mockCreate).toHaveBeenCalledWith({
        from: 'whatsapp:+14155551234',
        to: 'whatsapp:+821012345678',
        mediaUrl: ['https://example.com/image.jpg'],
        body: 'Check this out!',
      });
    });

    it('should handle send failure', async () => {
      mockCreate.mockRejectedValueOnce(new Error('API Error'));

      const result = await adapter.sendMessage('+821012345678', {
        type: 'text',
        text: 'Hello',
      });

      expect(result.success).toBe(false);
      expect(result.error).toBe('API Error');
    });

    it('공급사 코드만 errorCode 로 싣는다 — HTTP status 만 있으면 싣지 않는다', async () => {
      mockCreate.mockRejectedValueOnce(Object.assign(new Error('Too Many Requests'), { status: 429 }));
      const statusOnly = await adapter.sendMessage('+821012345678', { type: 'text', text: 'Hello' });
      expect(statusOnly).not.toHaveProperty('errorCode');

      mockCreate.mockRejectedValueOnce(Object.assign(new Error('Rate'), { status: 429, code: 63018 }));
      const withCode = await adapter.sendMessage('+821012345678', { type: 'text', text: 'Hello' });
      expect(withCode.errorCode).toBe(63018);
    });

    it('should return error when client not initialized', async () => {
      const adapterNoClient = new WhatsAppAdapter(undefined);

      const result = await adapterNoClient.sendMessage('+821012345678', {
        type: 'text',
        text: 'Hello',
      });

      expect(result.success).toBe(false);
      expect(result.error).toBe('Twilio client not initialized');
    });
  });

  describe('sendTemplateMessage', () => {
    it('should send a template message successfully', async () => {
      mockCreate.mockResolvedValueOnce({ sid: 'SM111222333' });

      const result = await adapter.sendTemplateMessage(
        '+821012345678',
        'HXTEMPLATE123',
        { name: 'John', date: '2024-01-30' },
      );

      expect(result.success).toBe(true);
      expect(result.channelMessageId).toBe('SM111222333');
      expect(mockCreate).toHaveBeenCalledWith({
        from: 'whatsapp:+14155551234',
        to: 'whatsapp:+821012345678',
        contentSid: 'HXTEMPLATE123',
        contentVariables: JSON.stringify({ name: 'John', date: '2024-01-30' }),
      });
    });

    it('should handle template send failure', async () => {
      mockCreate.mockRejectedValueOnce(new Error('Template not found'));

      const result = await adapter.sendTemplateMessage(
        '+821012345678',
        'INVALID_TEMPLATE',
        {},
      );

      expect(result.success).toBe(false);
      expect(result.error).toBe('Template not found');
    });

    it('실패 결과에 Twilio 코드를 싣고, 로그에는 변수 값 대신 키만 남긴다', async () => {
      const errorSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
      mockCreate.mockRejectedValueOnce(Object.assign(new Error('Too many requests'), { code: 63018 }));

      const result = await adapter.sendTemplateMessage('+821012345678', 'HXTEMPLATE123', {
        name: 'Budi Santoso',
        date: '2026-12-24',
      });

      expect(result).toMatchObject({ success: false, errorCode: 63018 });
      const logged = errorSpy.mock.calls.map((c) => c.map(String).join(' ')).join('\n');
      expect(logged).toContain('variableKeys=name,date');
      expect(logged).not.toContain('Budi Santoso');
      errorSpy.mockRestore();
    });
  });

  describe('실패 로그에 수신 번호를 남기지 않는다 (MD-772)', () => {
    const TO = '+12025550142';
    // Twilio 오류 문구에는 수신 번호가 실려 온다.
    const twilioError = () => Object.assign(new Error(`The 'To' number whatsapp:${TO} is not a valid phone number.`), { code: 21211 });
    let spies: jest.SpyInstance[];
    const logged = () => spies.flatMap((s) => s.mock.calls.map((c) => c.map(String).join(' '))).join('\n');

    beforeEach(() => {
      spies = (['log', 'warn', 'error'] as const).map((l) => jest.spyOn(Logger.prototype, l).mockImplementation(() => undefined));
    });
    afterEach(() => spies.forEach((s) => s.mockRestore()));

    it.each<[string, string, () => Promise<unknown>]>([
      ['Messaging API 발송', 'via Messaging API', () => (mockCreate.mockRejectedValueOnce(twilioError()), adapter.sendMessage(TO, { type: 'text', text: 'hi' }))],
      ['템플릿 발송', 'template message', () => (mockCreate.mockRejectedValueOnce(twilioError()), adapter.sendTemplateMessage(TO, 'HX1', {}))],
      ['Conversations 조회', 'fetch messages from Twilio', () => (mockList.mockRejectedValueOnce(twilioError()), adapter.fetchMessages('CH123'))],
    ])('%s 실패', async (_name, marker, run) => {
      const result = await run();

      expect(logged()).toContain(marker);
      expect(logged()).toContain("The 'To' number whatsapp:+*******0142");
      expect(logged()).not.toContain('12025550142');
      // 호스트로 돌려주는 오류는 그대로다.
      if (!Array.isArray(result)) expect((result as { error: string }).error).toContain(`whatsapp:${TO}`);
    });
  });

  describe('parseWebhookPayload', () => {
    it('should parse onMessageAdded event for inbound message', () => {
      const payload = {
        EventType: 'onMessageAdded',
        ConversationSid: 'CH123456789',
        MessageSid: 'IM987654321',
        Author: 'whatsapp:+821012345678',
        Body: 'Hello from customer',
        Source: 'API',
        DateCreated: '2024-01-30T10:00:00Z',
        ParticipantSid: 'MB123456',
        AccountSid: 'AC123456',
      };

      const result = adapter.parseWebhookPayload(payload);

      expect(result).not.toBeNull();
      expect(result?.type).toBe('message');
      expect(result?.channelConversationId).toBe('CH123456789');
      expect(result?.message?.direction).toBe('inbound');
      expect(result?.message?.contentText).toBe('Hello from customer');
      expect(result?.message?.channelMessageId).toBe('IM987654321');
    });

    it('should parse onMessageAdded event for outbound message (SDK)', () => {
      const payload = {
        EventType: 'onMessageAdded',
        ConversationSid: 'CH123456789',
        MessageSid: 'IM987654321',
        Author: 'system',
        Body: 'Hello from business',
        Source: 'SDK',
        DateCreated: '2024-01-30T10:00:00Z',
      };

      const result = adapter.parseWebhookPayload(payload);

      expect(result?.message?.direction).toBe('outbound');
    });

    it('should classify REST API self-echo (Source=API from our number) as outbound', () => {
      // Regression (MW-90 Bug 2): a message we send via the REST API is echoed
      // back with Source='API' — the same value inbound customer messages carry.
      // Author identity (our business number) must drive the direction.
      const payload = {
        EventType: 'onMessageAdded',
        ConversationSid: 'CH123456789',
        MessageSid: 'IM555000111',
        Author: 'whatsapp:+14155551234', // our business number (mockOptions)
        Body: 'Reply sent via REST API',
        Source: 'API',
        DateCreated: '2024-01-30T10:05:00Z',
      };

      const result = adapter.parseWebhookPayload(payload);

      expect(result?.message?.direction).toBe('outbound');
    });

    it('should keep customer message (Source=API from customer number) as inbound', () => {
      // Guards the fix above from over-classifying: a customer message also has
      // Source='API' but a non-business Author, so it must stay inbound.
      const payload = {
        EventType: 'onMessageAdded',
        ConversationSid: 'CH123456789',
        MessageSid: 'IM555000222',
        Author: 'whatsapp:+821099998888',
        Body: 'Customer message',
        Source: 'API',
        DateCreated: '2024-01-30T10:06:00Z',
      };

      const result = adapter.parseWebhookPayload(payload);

      expect(result?.message?.direction).toBe('inbound');
    });

    it('should synthesize a deterministic id when MessageSid is missing or blank', () => {
      // Regression (MW-90 Bug 1): a missing/blank MessageSid must not become ''
      // (which would silently merge distinct messages under the server upsert).
      const base = {
        EventType: 'onMessageAdded',
        ConversationSid: 'CH123456789',
        Author: 'whatsapp:+821012345678',
        Body: 'No sid here',
        Source: 'API',
        ParticipantSid: 'MB000111',
        DateCreated: '2024-01-30T10:07:00Z',
      };

      const missing = adapter.parseWebhookPayload({ ...base });
      const blank = adapter.parseWebhookPayload({ ...base, MessageSid: '   ' });

      const id = missing?.message?.channelMessageId;
      expect(id).toBeTruthy();
      expect(id).not.toBe('');
      expect(id).toMatch(/^wa-fallback-/);
      // Blank string is treated the same as missing.
      expect(blank?.message?.channelMessageId).toBe(id);
      // Deterministic: same payload → same id (so retried webhooks dedup).
      expect(adapter.parseWebhookPayload({ ...base })?.message?.channelMessageId).toBe(id);
    });

    it('should produce distinct fallback ids for distinct sid-less messages', () => {
      // Two different messages (different ParticipantSid) must not collapse to
      // one id — otherwise the empty-string merge bug just moves to the fallback.
      const a = adapter.parseWebhookPayload({
        EventType: 'onMessageAdded',
        ConversationSid: 'CH123456789',
        Author: 'whatsapp:+821012345678',
        Body: 'first',
        ParticipantSid: 'MB000111',
        DateCreated: '2024-01-30T10:08:00Z',
      });
      const b = adapter.parseWebhookPayload({
        EventType: 'onMessageAdded',
        ConversationSid: 'CH123456789',
        Author: 'whatsapp:+821012345678',
        Body: 'second',
        ParticipantSid: 'MB000222',
        DateCreated: '2024-01-30T10:09:00Z',
      });

      expect(a?.message?.channelMessageId).not.toBe(b?.message?.channelMessageId);
    });

    it('should synthesize a non-empty id for a Messaging API message missing SmsMessageSid', () => {
      const payload = {
        From: 'whatsapp:+821012345678',
        To: 'whatsapp:+14155551234',
        Body: 'Sandbox message without sid',
        NumMedia: '0',
        WaId: '821012345678',
      };

      const result = adapter.parseWebhookPayload(payload);

      const id = result?.message?.channelMessageId;
      expect(id).toBeTruthy();
      expect(id).not.toBe('');
      expect(id).toMatch(/^wa-fallback-/);
    });

    it('should parse onConversationAdded event', () => {
      const payload = {
        EventType: 'onConversationAdded',
        ConversationSid: 'CH123456789',
      };

      const result = adapter.parseWebhookPayload(payload);

      expect(result?.type).toBe('conversation_created');
      expect(result?.channelConversationId).toBe('CH123456789');
    });

    it('should parse onDeliveryUpdated event', () => {
      const payload = {
        EventType: 'onDeliveryUpdated',
        ConversationSid: 'CH123456789',
        MessageSid: 'IM987654321',
      };

      const result = adapter.parseWebhookPayload(payload);

      expect(result?.type).toBe('status_update');
      expect(result?.status?.status).toBe('delivered');
    });

    it('should parse message with media', () => {
      const payload = {
        EventType: 'onMessageAdded',
        ConversationSid: 'CH123456789',
        MessageSid: 'IM987654321',
        Author: 'whatsapp:+821012345678',
        Body: '',
        MediaContentType: 'image/jpeg',
        MediaUrl: 'https://twilio.com/media/123.jpg',
        Source: 'API',
        DateCreated: '2024-01-30T10:00:00Z',
      };

      const result = adapter.parseWebhookPayload(payload);

      expect(result?.message?.contentType).toBe('image');
      expect(result?.message?.contentMediaUrl).toBe('https://twilio.com/media/123.jpg');
    });

    it('should classify a voice note (audio/ogg) as audio, not file', () => {
      const payload = {
        EventType: 'onMessageAdded',
        ConversationSid: 'CH123456789',
        MessageSid: 'IM_AUDIO',
        Author: 'whatsapp:+821012345678',
        Body: '',
        MediaContentType: 'audio/ogg',
        MediaUrl: 'https://twilio.com/media/voice.ogg',
        Source: 'API',
        DateCreated: '2024-01-30T10:00:00Z',
      };

      const result = adapter.parseWebhookPayload(payload);

      expect(result?.message?.contentType).toBe('audio');
    });

    it('should classify a shared vCard (text/vcard) as contact, not file', () => {
      const payload = {
        EventType: 'onMessageAdded',
        ConversationSid: 'CH123456789',
        MessageSid: 'IM_VCARD',
        Author: 'whatsapp:+821012345678',
        Body: '',
        MediaContentType: 'text/vcard',
        MediaUrl: 'https://twilio.com/media/contact.vcf',
        Source: 'API',
        DateCreated: '2024-01-30T10:00:00Z',
      };

      const result = adapter.parseWebhookPayload(payload);

      expect(result?.message?.contentType).toBe('contact');
    });

    it('should still classify an unrecognized MIME type as file (fallback)', () => {
      const payload = {
        EventType: 'onMessageAdded',
        ConversationSid: 'CH123456789',
        MessageSid: 'IM_DOC',
        Author: 'whatsapp:+821012345678',
        Body: '',
        MediaContentType: 'application/pdf',
        MediaUrl: 'https://twilio.com/media/doc.pdf',
        Source: 'API',
        DateCreated: '2024-01-30T10:00:00Z',
      };

      const result = adapter.parseWebhookPayload(payload);

      expect(result?.message?.contentType).toBe('file');
    });

    it('should capture Click-to-WhatsApp ad referral into message metadata', () => {
      const payload = {
        SmsMessageSid: 'SM123456789',
        MessageSid: 'SM123456789',
        From: 'whatsapp:+821012345678',
        To: 'whatsapp:+14155551234',
        ProfileName: 'Jane Doe',
        Body: 'Hi, I saw your ad',
        NumMedia: '0',
        ReferralCtwaClid: 'ARxxxxCtwaClid',
        ReferralSourceId: '120209000000000',
        ReferralSourceType: 'ad',
        ReferralSourceUrl: 'https://fb.me/abc',
        ReferralHeadline: 'Glow up at MyWave',
        ReferralBody: 'Book your consultation today',
        ReferralMediaId: '987654321',
        ReferralMediaContentType: 'image/jpeg',
        ReferralMediaUrl: 'https://twilio.com/ad-media.jpg',
        ReferralNumMedia: '1',
      };

      const result = adapter.parseWebhookPayload(payload);

      expect(result?.type).toBe('message');
      expect(result?.message?.direction).toBe('inbound');
      const referral = result?.message?.metadata?.referral as
        | Record<string, string>
        | undefined;
      expect(referral).toBeDefined();
      expect(referral?.ctwaClid).toBe('ARxxxxCtwaClid');
      expect(referral?.sourceId).toBe('120209000000000');
      expect(referral?.sourceType).toBe('ad');
      expect(referral?.headline).toBe('Glow up at MyWave');
      expect(referral?.body).toBe('Book your consultation today');
      expect(referral?.mediaContentType).toBe('image/jpeg');
      expect(referral?.numMedia).toBe('1');
    });

    it('should not attach referral metadata for organic (non-ad) messages', () => {
      const payload = {
        SmsMessageSid: 'SM987654321',
        MessageSid: 'SM987654321',
        From: 'whatsapp:+821012345678',
        To: 'whatsapp:+14155551234',
        ProfileName: 'Jane Doe',
        Body: 'Just a normal message',
        NumMedia: '0',
      };

      const result = adapter.parseWebhookPayload(payload);

      expect(result?.type).toBe('message');
      expect(result?.message?.metadata).toBeDefined();
      expect(result?.message?.metadata).not.toHaveProperty('referral');
    });

    // MD-775: Twilio 는 광고가 아닌 메시지에도 ReferralNumMedia='0' 을 보낸다.
    // 이것만으로 referral 을 만들면 대화의 첫 유입 자리를 차지해 뒤의 광고 클릭이 대화에 안 남는다.
    it('should not attach referral when ReferralNumMedia is the only referral field (MD-775)', () => {
      const payload = {
        SmsMessageSid: 'SM555',
        MessageSid: 'SM555',
        From: 'whatsapp:+821012345678',
        To: 'whatsapp:+14155551234',
        ProfileName: 'Jane Doe',
        Body: 'Halo kak',
        NumMedia: '0',
        ReferralNumMedia: '0',
      };

      const result = adapter.parseWebhookPayload(payload);

      expect(result?.type).toBe('message');
      expect(result?.message?.metadata).not.toHaveProperty('referral');
    });

    it('should treat ReferralNumMedia with empty-string siblings as no referral', () => {
      const payload = {
        SmsMessageSid: 'SM556',
        MessageSid: 'SM556',
        From: 'whatsapp:+821012345678',
        To: 'whatsapp:+14155551234',
        Body: 'Halo',
        NumMedia: '0',
        ReferralNumMedia: '0',
        ReferralSourceId: '',
        ReferralCtwaClid: '',
      };

      const result = adapter.parseWebhookPayload(payload);

      expect(result?.message?.metadata).not.toHaveProperty('referral');
    });

    it('should keep a non-ad post/link referral that has content beyond numMedia', () => {
      // prod 에 실제로 있는 모양: wa.me·게시물 링크로 들어온 대화(광고 아님).
      const payload = {
        SmsMessageSid: 'SM557',
        MessageSid: 'SM557',
        From: 'whatsapp:+821012345678',
        To: 'whatsapp:+14155551234',
        Body: 'Halo',
        NumMedia: '0',
        ReferralNumMedia: '0',
        ReferralSourceUrl: 'https://wa.me/message/ABC',
      };

      const result = adapter.parseWebhookPayload(payload);

      expect(result?.message?.metadata?.referral).toEqual({
        sourceUrl: 'https://wa.me/message/ABC',
        numMedia: '0',
      });
    });

    it('should capture a quick-reply button tap id into message metadata', () => {
      // MV-497: an interactive template button tap arrives as a normal inbound
      // message — Body is the button's visible title, ButtonPayload is the stable
      // button id, and ButtonText is the title. We preserve the id so downstream
      // routing keys on a language/copy-independent value.
      const payload = {
        SmsMessageSid: 'SM222333444',
        MessageSid: 'SM222333444',
        From: 'whatsapp:+821012345678',
        To: 'whatsapp:+14155551234',
        ProfileName: 'Jane Doe',
        Body: 'Sudah ada planning',
        ButtonText: 'Sudah ada planning',
        ButtonPayload: 'stage_planning',
        NumMedia: '0',
      };

      const result = adapter.parseWebhookPayload(payload);

      expect(result?.type).toBe('message');
      expect(result?.message?.direction).toBe('inbound');
      expect(result?.message?.contentText).toBe('Sudah ada planning');
      expect(result?.message?.metadata?.buttonPayload).toBe('stage_planning');
      expect(result?.message?.metadata?.buttonText).toBe('Sudah ada planning');
    });

    it('should not attach button metadata for ordinary text messages', () => {
      const payload = {
        SmsMessageSid: 'SM333444555',
        MessageSid: 'SM333444555',
        From: 'whatsapp:+821012345678',
        To: 'whatsapp:+14155551234',
        ProfileName: 'Jane Doe',
        Body: 'Just a normal message',
        NumMedia: '0',
      };

      const result = adapter.parseWebhookPayload(payload);

      expect(result?.type).toBe('message');
      expect(result?.message?.metadata).toBeDefined();
      expect(result?.message?.metadata).not.toHaveProperty('buttonPayload');
      expect(result?.message?.metadata).not.toHaveProperty('buttonText');
    });

    it('should still classify an emoji reaction (ButtonPayload, no Body, reply sid) as a reaction', () => {
      // Regression: capturing the button id on the normal-message path must not
      // change how emoji reactions are detected — those carry ButtonPayload with
      // no Body and an OriginalRepliedMessageSid, and must stay type 'reaction'.
      const payload = {
        SmsMessageSid: 'SM444555666',
        MessageSid: 'SM444555666',
        From: 'whatsapp:+821012345678',
        To: 'whatsapp:+14155551234',
        ButtonPayload: '👍',
        OriginalRepliedMessageSid: 'SM000111222',
        NumMedia: '0',
      };

      const result = adapter.parseWebhookPayload(payload);

      expect(result?.type).toBe('reaction');
      expect(result?.reaction?.emoji).toBe('👍');
      expect(result?.reaction?.targetMessageId).toBe('SM000111222');
    });

    it('should return null for unknown event type', () => {
      const payload = {
        EventType: 'unknownEvent',
        ConversationSid: 'CH123456789',
      };

      const result = adapter.parseWebhookPayload(payload);

      expect(result).toBeNull();
    });

    it('should return null for invalid payload', () => {
      const result = adapter.parseWebhookPayload(null);
      expect(result).toBeNull();
    });

    it('알 수 없는 형식은 키 이름만 로그로 남긴다 — 번호 · 본문은 남기지 않는다', () => {
      const warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);

      adapter.parseWebhookPayload({ Foo: 'whatsapp:+12025550142', Body: 'rahasia' });

      const logged = JSON.stringify(warnSpy.mock.calls);
      expect(logged).toContain('Foo,Body');
      expect(logged).not.toMatch(/12025550142|rahasia/);
      warnSpy.mockRestore();
    });
  });

  describe('fetchMessages', () => {
    it('should fetch messages from conversation', async () => {
      mockList.mockResolvedValueOnce([
        {
          sid: 'IM123',
          author: 'whatsapp:+821012345678',
          body: 'Hello',
          dateCreated: new Date('2024-01-30T10:00:00Z'),
          participantSid: 'MB123',
          index: 0,
        },
        {
          sid: 'IM124',
          author: 'system',
          body: 'Hi there!',
          dateCreated: new Date('2024-01-30T10:01:00Z'),
          participantSid: 'MB124',
          index: 1,
        },
      ]);

      const messages = await adapter.fetchMessages('CH123456789', { limit: 50 });

      expect(messages).toHaveLength(2);
      expect(messages[0].channelMessageId).toBe('IM123');
      expect(messages[0].direction).toBe('inbound');
      expect(messages[1].direction).toBe('outbound');
    });

    it('should return empty array on error', async () => {
      mockList.mockRejectedValueOnce(new Error('API Error'));

      const messages = await adapter.fetchMessages('CH123456789');

      expect(messages).toEqual([]);
    });

    it('should return empty array when client not initialized', async () => {
      const adapterNoClient = new WhatsAppAdapter(undefined);

      const messages = await adapterNoClient.fetchMessages('CH123456789');

      expect(messages).toEqual([]);
    });
  });

  describe('generateAccessToken', () => {
    it('should generate a valid access token', async () => {
      const token = await adapter.generateAccessToken('user123');

      expect(token).toBe('mock-jwt-token');
    });
  });
});
