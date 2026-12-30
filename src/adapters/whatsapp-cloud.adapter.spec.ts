import { Logger } from '@nestjs/common';
import { WhatsAppCloudAdapter } from './whatsapp-cloud.adapter';
import type { OmnichannelModuleOptions } from '../interfaces';
import { BIZ_OPAQUE_CALLBACK_DATA_MAX_LENGTH } from '../providers/whatsapp-cloud';

const okSend = (id = 'wamid.OUT1') =>
  new Response(JSON.stringify({ messaging_product: 'whatsapp', contacts: [{ input: '1', wa_id: '1' }], messages: [{ id }] }), {
    status: 200,
  });

const graphError = (code: number, message: string, details?: string, status = 400) =>
  new Response(
    JSON.stringify({ error: { code, message, type: 'OAuthException', ...(details ? { error_data: { details } } : {}) } }),
    { status },
  );

describe('WhatsAppCloudAdapter', () => {
  let fetchSpy: jest.SpyInstance;
  let errorSpy: jest.SpyInstance;

  const moduleOptions = {
    whatsappCloud: { accessToken: 'module-token', appSecret: 's', graphApiVersion: 'v27.0' },
  } as OmnichannelModuleOptions;
  const channel = { whatsappProvider: 'meta_cloud' as const, whatsappCloud: { phoneNumberId: '106540352242922' } };

  const sentBody = () => JSON.parse(fetchSpy.mock.calls[0][1].body as string);

  beforeEach(() => {
    fetchSpy = jest.spyOn(globalThis, 'fetch');
    errorSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'debug').mockImplementation(() => undefined);
  });

  afterEach(() => jest.restoreAllMocks());

  describe('sendMessage', () => {
    it('번호 id 로 보내고 wamid 를 돌려준다 — 모듈 토큰 + 채널 번호 id 를 합친다', async () => {
      fetchSpy.mockResolvedValueOnce(okSend('wamid.HBg1'));
      const adapter = new WhatsAppCloudAdapter(moduleOptions);

      const result = await adapter.sendMessage('whatsapp:+12025550142', { type: 'text', text: 'Halo' }, channel);

      expect(result).toEqual({ success: true, channelMessageId: 'wamid.HBg1' });
      const [url, init] = fetchSpy.mock.calls[0];
      expect(url).toBe('https://graph.facebook.com/v27.0/106540352242922/messages');
      expect(init.method).toBe('POST');
      expect(init.headers.authorization).toBe('Bearer module-token');
      expect(sentBody()).toMatchObject({ to: '12025550142', type: 'text', text: { body: 'Halo' } });
    });

    it('채널 토큰이 모듈 토큰보다 우선하고, 빈 값은 덮지 않는다', async () => {
      fetchSpy.mockResolvedValueOnce(okSend());
      const adapter = new WhatsAppCloudAdapter(moduleOptions);

      await adapter.sendMessage('1', { type: 'text', text: 'x' }, {
        whatsappCloud: { phoneNumberId: 'P', accessToken: 'channel-token', graphApiVersion: '' },
      });

      expect(fetchSpy.mock.calls[0][1].headers.authorization).toBe('Bearer channel-token');
      expect(fetchSpy.mock.calls[0][0]).toBe('https://graph.facebook.com/v27.0/P/messages');
    });

    it('이미지 · 파일은 link 로 보낸다', async () => {
      fetchSpy.mockResolvedValueOnce(okSend()).mockResolvedValueOnce(okSend());
      const adapter = new WhatsAppCloudAdapter(moduleOptions);

      await adapter.sendMessage('1', { type: 'image', mediaUrl: 'https://cdn.example/a.jpg', text: 'cap' }, channel);
      await adapter.sendMessage('1', { type: 'file', mediaUrl: 'https://cdn.example/b.pdf' }, channel);

      expect(sentBody()).toMatchObject({ type: 'image', image: { link: 'https://cdn.example/a.jpg', caption: 'cap' } });
      expect(JSON.parse(fetchSpy.mock.calls[1][1].body)).toMatchObject({
        type: 'document',
        document: { link: 'https://cdn.example/b.pdf', filename: 'b.pdf' },
      });
    });

    it('messagingAccountId 가 설정되면 싣는다', async () => {
      fetchSpy.mockResolvedValueOnce(okSend());
      const adapter = new WhatsAppCloudAdapter(moduleOptions);
      await adapter.sendMessage('1', { type: 'text', text: 'x' }, {
        whatsappCloud: { phoneNumberId: 'P', messagingAccountId: '555000' },
      });
      expect(sentBody().messaging_account_id).toBe('555000');
    });

    it('Graph 오류는 [코드] 메시지 — 상세 로 접고 errorCode 를 싣는다', async () => {
      fetchSpy.mockResolvedValueOnce(
        graphError(131047, 'Re-engagement message', 'Message failed to send because more than 24 hours have passed'),
      );
      const adapter = new WhatsAppCloudAdapter(moduleOptions);

      const result = await adapter.sendMessage('1', { type: 'text', text: 'x' }, channel);

      expect(result).toEqual({
        success: false,
        error: '[131047] Re-engagement message — Message failed to send because more than 24 hours have passed',
        errorCode: 131047,
      });
      expect(errorSpy).toHaveBeenCalled();
    });

    it('네트워크 실패도 던지지 않고 실패 결과로', async () => {
      fetchSpy.mockRejectedValueOnce(new TypeError('fetch failed'));
      const adapter = new WhatsAppCloudAdapter(moduleOptions);
      await expect(adapter.sendMessage('1', { type: 'text', text: 'x' }, channel)).resolves.toMatchObject({
        success: false,
        error: 'fetch failed',
      });
    });

    it('연결 실패 뒤 다시 보내 성공하면 성공으로 돌려주고 경고를 남긴다 (AXRND-509)', async () => {
      const warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      const refused = Object.assign(new Error('connect'), { code: 'ECONNREFUSED', syscall: 'connect' });
      fetchSpy
        .mockRejectedValueOnce(Object.assign(new TypeError('fetch failed'), { cause: refused }))
        .mockResolvedValueOnce(okSend('wamid.HBg2'));
      const adapter = new WhatsAppCloudAdapter(moduleOptions);
      await expect(adapter.sendMessage('1', { type: 'text', text: 'x' }, channel)).resolves.toEqual({
        success: true,
        channelMessageId: 'wamid.HBg2',
      });
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('fetch failed (ECONNREFUSED)'));
      expect(errorSpy).not.toHaveBeenCalled();
    });

    it('응답에 메시지 id 가 없으면 실패로', async () => {
      fetchSpy.mockResolvedValueOnce(new Response(JSON.stringify({ messages: [] }), { status: 200 }));
      const adapter = new WhatsAppCloudAdapter(moduleOptions);
      await expect(adapter.sendMessage('1', { type: 'text', text: 'x' }, channel)).resolves.toMatchObject({
        success: false,
      });
    });

    it('토큰 · 번호 id 가 없으면 Graph 를 부르지 않는다', async () => {
      const adapter = new WhatsAppCloudAdapter(undefined);
      await expect(adapter.sendMessage('1', { type: 'text', text: 'x' }, channel)).resolves.toMatchObject({
        success: false,
      });
      await expect(new WhatsAppCloudAdapter(moduleOptions).sendMessage('1', { type: 'text', text: 'x' })).resolves.toMatchObject({
        success: false,
      });
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('수신자 · 본문이 비면 Graph 를 부르지 않는다', async () => {
      const adapter = new WhatsAppCloudAdapter(moduleOptions);
      await expect(adapter.sendMessage('whatsapp:', { type: 'text', text: 'x' }, channel)).resolves.toMatchObject({ success: false });
      await expect(adapter.sendMessage('1', { type: 'text', text: '' }, channel)).resolves.toMatchObject({ success: false });
      await expect(adapter.sendMessage('1', { type: 'image' }, channel)).resolves.toMatchObject({ success: false });
      expect(fetchSpy).not.toHaveBeenCalled();
    });
  });

  describe('템플릿', () => {
    it('sendTemplate: 이름 + 언어 + 번호 순서 인자', async () => {
      fetchSpy.mockResolvedValueOnce(okSend('wamid.T1'));
      const adapter = new WhatsAppCloudAdapter(moduleOptions);

      const result = await adapter.sendTemplate(
        'whatsapp:+12025550142',
        { name: 'booking_reminder', language: 'id' },
        { '1': 'Budi', '2': '14:00' },
        channel,
      );

      expect(result).toEqual({ success: true, channelMessageId: 'wamid.T1' });
      expect(sentBody().template).toEqual({
        name: 'booking_reminder',
        language: { code: 'id' },
        components: [{ type: 'body', parameters: [{ type: 'text', text: 'Budi' }, { type: 'text', text: '14:00' }] }],
      });
    });

    it('실패 로그에 변수 값(고객 이름)을 남기지 않는다', async () => {
      fetchSpy.mockResolvedValueOnce(graphError(132001, 'Template name does not exist in the translation'));
      const adapter = new WhatsAppCloudAdapter(moduleOptions);

      await adapter.sendTemplate('1', { name: 'nope', language: 'id' }, { '1': 'Budi Santoso' }, channel);

      expect(JSON.stringify(errorSpy.mock.calls)).not.toContain('Budi Santoso');
    });

    it('sendTemplateMessage: cloud:<언어>:<이름> 만 받는다 — ContentSid 는 Graph 를 부르지 않고 거부', async () => {
      fetchSpy.mockResolvedValueOnce(okSend());
      const adapter = new WhatsAppCloudAdapter(moduleOptions);

      await expect(adapter.sendTemplateMessage('1', 'cloud:en_US:hello_world', {}, channel)).resolves.toMatchObject({
        success: true,
      });
      expect(sentBody().template).toEqual({ name: 'hello_world', language: { code: 'en_US' } });

      const rejected = await adapter.sendTemplateMessage('1', 'HX0123456789abcdef0123456789abcdef', {}, channel);
      expect(rejected.success).toBe(false);
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    });

    it('이름 · 언어가 비면 거부', async () => {
      const adapter = new WhatsAppCloudAdapter(moduleOptions);
      await expect(adapter.sendTemplate('1', { name: '', language: 'id' }, {}, channel)).resolves.toMatchObject({ success: false });
      expect(fetchSpy).not.toHaveBeenCalled();
    });
  });

  describe('bizOpaqueCallbackData (AXRND-506)', () => {
    const template = { name: 'booking_reminder', language: 'id' };

    it('몸통 최상위에 biz_opaque_callback_data 로 싣는다', async () => {
      fetchSpy.mockResolvedValueOnce(okSend('wamid.O1'));
      const adapter = new WhatsAppCloudAdapter(moduleOptions);

      const result = await adapter.sendTemplate('1', template, {}, channel, {
        bizOpaqueCallbackData: 'mvbc:production:12:3456',
      });

      expect(result).toEqual({ success: true, channelMessageId: 'wamid.O1' });
      expect(sentBody()).toMatchObject({ type: 'template', biz_opaque_callback_data: 'mvbc:production:12:3456' });
      expect(sentBody().template).not.toHaveProperty('biz_opaque_callback_data');
    });

    it('MM API 경로(/marketing_messages)에도 싣는다 — product_policy 와 함께', async () => {
      fetchSpy.mockResolvedValueOnce(okSend());
      const adapter = new WhatsAppCloudAdapter({
        whatsappCloud: { ...moduleOptions.whatsappCloud, marketingMessages: true },
      } as OmnichannelModuleOptions);

      await adapter.sendTemplate('1', { ...template, category: 'MARKETING' }, {}, channel, {
        bizOpaqueCallbackData: 'x',
      });

      expect(String(fetchSpy.mock.calls[0][0])).toMatch(/\/marketing_messages$/);
      expect(sentBody()).toMatchObject({ product_policy: 'CLOUD_API_FALLBACK', biz_opaque_callback_data: 'x' });
    });

    it.each([
      ['옵션 없음', undefined],
      ['빈 객체', {}],
      ['빈 문자열', { bizOpaqueCallbackData: '' }],
    ])('%s 이면 칸을 싣지 않는다(1.19.0 과 같은 몸통)', async (_label, options) => {
      fetchSpy.mockResolvedValueOnce(okSend());
      const adapter = new WhatsAppCloudAdapter(moduleOptions);
      await adapter.sendTemplate('1', template, {}, channel, options);
      expect(sentBody()).not.toHaveProperty('biz_opaque_callback_data');
    });

    it('512자는 보내고, 513자는 Graph 를 부르지 않고 실패로 돌려준다', async () => {
      fetchSpy.mockResolvedValueOnce(okSend());
      const adapter = new WhatsAppCloudAdapter(moduleOptions);

      const atLimit = await adapter.sendTemplate('1', template, {}, channel, {
        bizOpaqueCallbackData: 'a'.repeat(BIZ_OPAQUE_CALLBACK_DATA_MAX_LENGTH),
      });
      const over = await adapter.sendTemplate('1', template, {}, channel, {
        bizOpaqueCallbackData: 'a'.repeat(BIZ_OPAQUE_CALLBACK_DATA_MAX_LENGTH + 1),
      });

      expect(atLimit.success).toBe(true);
      expect(over).toMatchObject({ success: false });
      expect(over.error).toContain('512');
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    });

    it('sendTemplateMessage(규약 경로)는 opaque 를 싣지 않는다', async () => {
      fetchSpy.mockResolvedValueOnce(okSend());
      const adapter = new WhatsAppCloudAdapter(moduleOptions);
      await adapter.sendTemplateMessage('1', 'cloud:id:booking_reminder', {}, channel);
      expect(sentBody()).not.toHaveProperty('biz_opaque_callback_data');
    });
  });

  describe('번호 없는 고객(BSUID) 수신자 (AXRND-507)', () => {
    const BSUID = 'US.13491208655302741918';
    const BSUID_ADDR = `whatsapp:${BSUID}`;

    it('sendMessage: whatsapp:<BSUID> 는 to 대신 recipient 로 — 숫자만 골라 번호로 보내지 않는다', async () => {
      fetchSpy.mockResolvedValueOnce(okSend('wamid.B1'));
      const adapter = new WhatsAppCloudAdapter(moduleOptions);

      const result = await adapter.sendMessage(BSUID_ADDR, { type: 'text', text: 'Halo' }, channel);

      expect(result).toEqual({ success: true, channelMessageId: 'wamid.B1' });
      expect(sentBody()).toMatchObject({ recipient: BSUID, type: 'text', text: { body: 'Halo' } });
      expect(sentBody()).not.toHaveProperty('to');
    });

    it('sendTemplate: 유틸리티 · 마케팅은 recipient 로 보낸다(MM API 경로 포함)', async () => {
      fetchSpy.mockResolvedValueOnce(okSend()).mockResolvedValueOnce(okSend());
      const adapter = new WhatsAppCloudAdapter({
        whatsappCloud: { ...moduleOptions.whatsappCloud, marketingMessages: true },
      } as OmnichannelModuleOptions);

      await adapter.sendTemplate(BSUID_ADDR, { name: 'visit_follow_up', language: 'id', category: 'UTILITY' }, {}, channel);
      await adapter.sendTemplate(BSUID_ADDR, { name: 'promo', language: 'id', category: 'MARKETING' }, {}, channel);

      expect(sentBody()).toMatchObject({ recipient: BSUID });
      expect(fetchSpy.mock.calls[1][0]).toMatch(/\/marketing_messages$/);
      expect(JSON.parse(fetchSpy.mock.calls[1][1].body)).toMatchObject({ recipient: BSUID });
      expect(JSON.parse(fetchSpy.mock.calls[1][1].body)).not.toHaveProperty('to');
    });

    it('인증 템플릿은 BSUID 에게 보내지 않는다(Meta 131062) — Graph 를 부르지 않는다. 번호에는 보낸다', async () => {
      fetchSpy.mockResolvedValueOnce(okSend());
      const adapter = new WhatsAppCloudAdapter(moduleOptions);
      const otp = { name: 'login_code', language: 'id', category: 'AUTHENTICATION' };

      const blocked = await adapter.sendTemplate(BSUID_ADDR, otp, { '1': '123456' }, channel);
      expect(blocked).toMatchObject({ success: false, error: expect.stringContaining('131062') });
      expect(fetchSpy).not.toHaveBeenCalled();

      await expect(adapter.sendTemplate('whatsapp:+12025550142', otp, { '1': '123456' }, channel)).resolves.toMatchObject({
        success: true,
      });
      expect(sentBody()).toMatchObject({ to: '12025550142' });
    });

    it('BSUID 가 아닌데 글자가 섞인 식별자는 Graph 를 부르지 않고 실패', async () => {
      const adapter = new WhatsAppCloudAdapter(moduleOptions);
      await expect(
        adapter.sendMessage('whatsapp:my.1777526063336215', { type: 'text', text: 'x' }, channel),
      ).resolves.toMatchObject({ success: false });
      await expect(
        adapter.sendTemplate('whatsapp:abc', { name: 'promo', language: 'id' }, {}, channel),
      ).resolves.toMatchObject({ success: false });
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('Meta 가 BSUID 발송을 거절하면 errorCode 를 그대로 싣는다', async () => {
      fetchSpy.mockResolvedValueOnce(graphError(131062, 'Business-scoped User ID (BSUID) recipients are not supported for this message.'));
      const adapter = new WhatsAppCloudAdapter(moduleOptions);

      const result = await adapter.sendTemplate(BSUID_ADDR, { name: 'login_code', language: 'id' }, {}, channel);

      expect(result).toMatchObject({ success: false, errorCode: 131062 });
    });
  });

  it('발송 실패 로그 — 오류 문구의 번호는 가리고 오류 코드는 그대로 남긴다 (MD-772)', async () => {
    fetchSpy.mockResolvedValueOnce(graphError(131026, 'Message undeliverable', 'to +12025550142'));

    const result = await new WhatsAppCloudAdapter(moduleOptions).sendMessage('12025550142', { type: 'text', text: 'Halo' }, channel);

    expect(result.error).toContain('+12025550142');
    expect(JSON.stringify(errorSpy.mock.calls)).toContain('[131026] Message undeliverable — to +*******0142');
    expect(JSON.stringify(errorSpy.mock.calls)).not.toContain('12025550142');
  });

  it('발송 로그에는 메시지 id 의 끝자리만 — wamid 는 고객 번호를 담고 있다. 돌려주는 값은 전체 (MD-772)', async () => {
    const WAMID = 'wamid.HQsxMjAyNTU1MDE0MhUCABEYEjNFQjBBMUIyQzNENEU1RjZBNwA=';
    fetchSpy.mockResolvedValueOnce(okSend(WAMID));
    const logSpy = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);

    const result = await new WhatsAppCloudAdapter(moduleOptions).sendMessage('12025550142', { type: 'text', text: 'Halo' }, channel);

    expect(result).toEqual({ success: true, channelMessageId: WAMID });
    expect(JSON.stringify(logSpy.mock.calls)).toContain('wamid.…NEU1RjZBNwA=');
    expect(JSON.stringify(logSpy.mock.calls)).not.toContain(WAMID);
  });

  describe('마케팅 템플릿 경로 (marketingMessages)', () => {
    const mmOptions = {
      whatsappCloud: { ...moduleOptions.whatsappCloud, marketingMessages: true },
    } as OmnichannelModuleOptions;
    const promo = { name: 'promo_desember', language: 'id', category: 'MARKETING' };
    const sentUrl = () => String(fetchSpy.mock.calls[0][0]);

    it('옵션을 켜고 카테고리가 MARKETING 이면 /marketing_messages + CLOUD_API_FALLBACK — 카테고리는 몸통에 싣지 않는다', async () => {
      fetchSpy.mockResolvedValueOnce(okSend('wamid.MM1'));
      const logSpy = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
      const adapter = new WhatsAppCloudAdapter(mmOptions);

      const result = await adapter.sendTemplate('6281200000001', promo, { '1': 'Budi' }, channel);

      expect(result).toEqual({ success: true, channelMessageId: 'wamid.MM1' });
      expect(sentUrl()).toBe('https://graph.facebook.com/v27.0/106540352242922/marketing_messages');
      expect(sentBody()).toMatchObject({ messaging_product: 'whatsapp', type: 'template', product_policy: 'CLOUD_API_FALLBACK' });
      expect(sentBody().template).toEqual({
        name: 'promo_desember',
        language: { code: 'id' },
        components: [{ type: 'body', parameters: [{ type: 'text', text: 'Budi' }] }],
      });
      // Meta 권고: 메시지 id 마다 보낸 경로를 남긴다.
      expect(JSON.stringify(logSpy.mock.calls)).toContain('via marketing_messages');
      expect(JSON.stringify(logSpy.mock.calls)).toContain('wamid.MM1');
    });

    it('카테고리 대소문자 · 앞뒤 공백은 무시한다', async () => {
      fetchSpy.mockResolvedValueOnce(okSend());
      const adapter = new WhatsAppCloudAdapter(mmOptions);
      await adapter.sendTemplate('1', { ...promo, category: ' marketing ' }, {}, channel);
      expect(sentUrl()).toMatch(/\/marketing_messages$/);
    });

    it.each([
      ['UTILITY', 'UTILITY'],
      ['AUTHENTICATION', 'AUTHENTICATION'],
      ['카테고리 모름', undefined],
      ['빈 문자열', ''],
    ])('옵션을 켜도 %s 는 /messages — product_policy 를 싣지 않는다', async (_label, category) => {
      fetchSpy.mockResolvedValueOnce(okSend());
      const adapter = new WhatsAppCloudAdapter(mmOptions);
      await adapter.sendTemplate('1', { name: 'booking_reminder', language: 'id', category }, {}, channel);
      expect(sentUrl()).toBe('https://graph.facebook.com/v27.0/106540352242922/messages');
      expect(sentBody()).not.toHaveProperty('product_policy');
    });

    it('옵션이 꺼져 있으면(기본) MARKETING 도 /messages — 1.16.0 과 같다', async () => {
      fetchSpy.mockResolvedValueOnce(okSend());
      const adapter = new WhatsAppCloudAdapter(moduleOptions);
      await adapter.sendTemplate('1', promo, {}, channel);
      expect(sentUrl()).toMatch(/\/messages$/);
      expect(sentBody()).not.toHaveProperty('product_policy');
    });

    it('sendTemplateMessage(cloud:<언어>:<이름>)는 카테고리를 모르니 /messages', async () => {
      fetchSpy.mockResolvedValueOnce(okSend());
      const adapter = new WhatsAppCloudAdapter(mmOptions);
      await adapter.sendTemplateMessage('1', 'cloud:id:promo_desember', {}, channel);
      expect(sentUrl()).toMatch(/\/messages$/);
    });

    it('MM API 오류도 [코드] 메시지 로 접고 errorCode 를 싣는다(예: 131063 Cloud 마케팅 꺼짐)', async () => {
      fetchSpy.mockResolvedValueOnce(graphError(131063, 'Marketing templates disabled for Cloud API'));
      const adapter = new WhatsAppCloudAdapter(mmOptions);
      const result = await adapter.sendTemplate('1', promo, { '1': 'Budi Santoso' }, channel);
      expect(result).toMatchObject({ success: false, errorCode: 131063 });
      expect(result.error).toContain('131063');
      expect(JSON.stringify(errorSpy.mock.calls)).not.toContain('Budi Santoso');
    });

    it('채널 토큰 · 번호 id 가 없으면 MM 경로도 Graph 를 부르지 않는다', async () => {
      const adapter = new WhatsAppCloudAdapter({ whatsappCloud: { marketingMessages: true } } as OmnichannelModuleOptions);
      await expect(adapter.sendTemplate('1', promo, {}, undefined)).resolves.toMatchObject({ success: false });
      expect(fetchSpy).not.toHaveBeenCalled();
    });
  });

  describe('수신 · 조회', () => {
    it('parseWebhookEvents 는 메시지와 상태를 모두, parseWebhookPayload 는 첫 이벤트만', () => {
      const adapter = new WhatsAppCloudAdapter(moduleOptions);
      const payload = {
        object: 'whatsapp_business_account',
        entry: [
          {
            changes: [
              {
                field: 'messages',
                value: {
                  metadata: { display_phone_number: '12125550100', phone_number_id: 'P' },
                  messages: [{ from: '12025550142', id: 'wamid.IN', timestamp: '1765332000', type: 'text', text: { body: 'x' } }],
                  statuses: [{ id: 'wamid.OUT', status: 'read', recipient_id: '12025550142' }],
                },
              },
            ],
          },
        ],
      };
      expect(adapter.parseWebhookEvents(payload).events).toHaveLength(2);
      expect(adapter.parseWebhookPayload(payload)?.type).toBe('message');
      expect(adapter.parseWebhookPayload({ object: 'instagram' })).toBeNull();
    });

    it('fetchMessages 는 빈 배열 — Cloud API 에는 목록 조회가 없다', async () => {
      await expect(new WhatsAppCloudAdapter(moduleOptions).fetchMessages()).resolves.toEqual([]);
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('downloadMedia: 토큰이 없으면 null', async () => {
      await expect(new WhatsAppCloudAdapter(undefined).downloadMedia({ id: 'M' })).resolves.toBeNull();
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('downloadMedia: 채널 토큰으로 두 번 부른다', async () => {
      fetchSpy
        .mockResolvedValueOnce(new Response(JSON.stringify({ url: 'https://lookaside.fbsbx.com/x', mime_type: 'image/png' })))
        .mockResolvedValueOnce(new Response(new Uint8Array([1, 2]), { headers: { 'content-type': 'image/png' } }));

      const media = await new WhatsAppCloudAdapter(moduleOptions).downloadMedia({ id: 'M' }, {
        whatsappCloud: { accessToken: 'channel-token' },
      });

      expect(media).toEqual({ data: Buffer.from([1, 2]), mimeType: 'image/png' });
      expect(fetchSpy.mock.calls[0][1].headers.authorization).toBe('Bearer channel-token');
    });
  });
});
