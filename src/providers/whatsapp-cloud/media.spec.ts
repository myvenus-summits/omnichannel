import { downloadWhatsAppMedia, isMetaMediaUrl } from './media';

const TOKEN = 'test-token';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

function binaryResponse(bytes: Uint8Array, headers: Record<string, string> = {}, status = 200): Response {
  return new Response(bytes, { status, headers });
}

describe('downloadWhatsAppMedia', () => {
  it('id 로 URL 을 묻고, 그 URL 을 토큰을 붙여 내려받는다', async () => {
    const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);
    const fetchImpl = jest
      .fn()
      .mockResolvedValueOnce(
        jsonResponse({ url: 'https://lookaside.fbsbx.com/whatsapp_business/attachments/?mid=1', mime_type: 'image/jpeg', file_size: 4 }),
      )
      .mockResolvedValueOnce(binaryResponse(bytes, { 'content-type': 'image/jpeg' }));

    const result = await downloadWhatsAppMedia('1479537139650973', TOKEN, { fetchImpl });

    expect(result).toEqual({ data: Buffer.from(bytes), mimeType: 'image/jpeg' });
    expect(fetchImpl.mock.calls[0][0]).toBe('https://graph.facebook.com/v21.0/1479537139650973');
    expect(fetchImpl.mock.calls[0][1].headers.authorization).toBe(`Bearer ${TOKEN}`);
    expect(fetchImpl.mock.calls[1][0]).toBe('https://lookaside.fbsbx.com/whatsapp_business/attachments/?mid=1');
    expect(fetchImpl.mock.calls[1][1].headers.authorization).toBe(`Bearer ${TOKEN}`);
  });

  it('다운로드 응답에 content-type 이 없으면 조회 응답의 mime_type 을 쓴다', async () => {
    const fetchImpl = jest
      .fn()
      .mockResolvedValueOnce(jsonResponse({ url: 'https://lookaside.fbsbx.com/x', mime_type: 'application/pdf' }))
      // 실제 Response 는 본문을 주면 content-type 을 스스로 채운다 — 헤더 없는 응답을 직접 만든다.
      .mockResolvedValueOnce({
        ok: true,
        headers: new Headers(),
        arrayBuffer: async () => new Uint8Array([1]).buffer,
      } as unknown as Response);

    const result = await downloadWhatsAppMedia('M', TOKEN, { fetchImpl });
    expect(result).toEqual({ data: Buffer.from([1]), mimeType: 'application/pdf' });
  });

  it('API 버전을 바꿀 수 있다', async () => {
    const fetchImpl = jest.fn().mockResolvedValueOnce(jsonResponse({ error: { code: 100, message: 'x' } }, 400));
    await downloadWhatsAppMedia('M', TOKEN, { fetchImpl, graphApiVersion: 'v23.0' });
    expect(fetchImpl.mock.calls[0][0]).toBe('https://graph.facebook.com/v23.0/M');
  });

  it('조회가 실패하면(만료 · 삭제 · 권한) null', async () => {
    const fetchImpl = jest
      .fn()
      .mockResolvedValueOnce(jsonResponse({ error: { code: 100, message: 'Unsupported get request' } }, 400));
    await expect(downloadWhatsAppMedia('M', TOKEN, { fetchImpl })).resolves.toBeNull();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('조회 응답에 url 이 없으면 null', async () => {
    const fetchImpl = jest.fn().mockResolvedValueOnce(jsonResponse({ id: 'M' }));
    await expect(downloadWhatsAppMedia('M', TOKEN, { fetchImpl })).resolves.toBeNull();
  });

  it('url 이 https 가 아니면 토큰을 싣지 않고 null', async () => {
    const fetchImpl = jest.fn().mockResolvedValueOnce(jsonResponse({ url: 'http://evil.example/x' }));
    await expect(downloadWhatsAppMedia('M', TOKEN, { fetchImpl })).resolves.toBeNull();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('https 라도 Meta 도메인이 아니면 토큰을 싣지 않고 null', async () => {
    const fetchImpl = jest.fn().mockResolvedValueOnce(jsonResponse({ url: 'https://attacker.example/x' }));
    await expect(downloadWhatsAppMedia('M', TOKEN, { fetchImpl })).resolves.toBeNull();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('다운로드가 실패하면(404 · 네트워크) null', async () => {
    const notFound = jest
      .fn()
      .mockResolvedValueOnce(jsonResponse({ url: 'https://lookaside.fbsbx.com/x' }))
      .mockResolvedValueOnce(binaryResponse(new Uint8Array(), {}, 404));
    await expect(downloadWhatsAppMedia('M', TOKEN, { fetchImpl: notFound })).resolves.toBeNull();

    const network = jest
      .fn()
      .mockResolvedValueOnce(jsonResponse({ url: 'https://lookaside.fbsbx.com/x' }))
      .mockRejectedValueOnce(new TypeError('fetch failed'));
    await expect(downloadWhatsAppMedia('M', TOKEN, { fetchImpl: network })).resolves.toBeNull();
  });

  it('상한(100MB)을 넘는다고 선언한 응답은 본문을 읽지 않고 null', async () => {
    const arrayBuffer = jest.fn();
    const fetchImpl = jest
      .fn()
      .mockResolvedValueOnce(jsonResponse({ url: 'https://lookaside.fbsbx.com/x' }))
      .mockResolvedValueOnce({
        ok: true,
        headers: new Headers({ 'content-length': String(101 * 1024 * 1024) }),
        arrayBuffer,
      } as unknown as Response);
    await expect(downloadWhatsAppMedia('M', TOKEN, { fetchImpl })).resolves.toBeNull();
    expect(arrayBuffer).not.toHaveBeenCalled();
  });
});

describe('downloadWhatsAppMedia — content-length 없는 응답', () => {
  it('상한을 넘는 순간 읽기를 멈추고 null — 끝까지 받지 않는다', async () => {
    let pulled = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += 1;
        controller.enqueue(new Uint8Array(4));
        if (pulled >= 10) controller.close();
      },
    });
    const fetchImpl = jest
      .fn()
      .mockResolvedValueOnce(jsonResponse({ url: 'https://lookaside.fbsbx.com/x' }))
      .mockResolvedValueOnce({ ok: true, headers: new Headers(), body } as unknown as Response);

    await expect(downloadWhatsAppMedia('M', 'test-token', { fetchImpl, maxBytes: 10 })).resolves.toBeNull();
    // 4바이트 × 3 = 12 > 10 에서 멈춘다. 10덩어리를 다 당기지 않는다.
    expect(pulled).toBeLessThan(10);
  });

  it('상한 안이면 덩어리를 이어 붙여 돌려준다', async () => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array([1, 2]));
        controller.enqueue(new Uint8Array([3]));
        controller.close();
      },
    });
    const fetchImpl = jest
      .fn()
      .mockResolvedValueOnce(jsonResponse({ url: 'https://lookaside.fbsbx.com/x', mime_type: 'image/png' }))
      .mockResolvedValueOnce({ ok: true, headers: new Headers(), body } as unknown as Response);

    await expect(downloadWhatsAppMedia('M', 'test-token', { fetchImpl, maxBytes: 3 })).resolves.toEqual({
      data: Buffer.from([1, 2, 3]),
      mimeType: 'image/png',
    });
  });
});

describe('isMetaMediaUrl', () => {
  it.each([
    ['https://lookaside.fbsbx.com/whatsapp_business/attachments/?mid=1', true],
    ['https://scontent.xx.fbcdn.net/v/t1/a.jpg', true],
    ['https://mmg.whatsapp.net/d/f/a.enc', true],
    ['https://graph.facebook.com/v21.0/x', true],
    ['http://lookaside.fbsbx.com/x', false],
    ['https://lookaside.fbsbx.com.attacker.example/x', false],
    ['https://fbsbx.com.attacker.example/x', false],
    ['https://notfbsbx.com/x', false],
    ['not a url', false],
    ['', false],
  ])('%s → %s', (url, expected) => {
    expect(isMetaMediaUrl(url)).toBe(expected);
  });
});
