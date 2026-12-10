import { fetchTemplateImage, TEMPLATE_IMAGE_MAX_BYTES, uploadTemplateMedia } from './template-upload';

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xdb, 0, 1]);

describe('fetchTemplateImage', () => {
  it('https 이미지를 리다이렉트 금지로 받는다', async () => {
    const fetchImpl = jest.fn(async () => new Response(JPEG, { status: 200 }));
    const result = await fetchTemplateImage('https://cdn.example.com/a/b.JPG', { fetchImpl: fetchImpl as unknown as typeof fetch });
    expect(result).toEqual({ ok: true, image: { data: JPEG, mimeType: 'image/jpeg', fileName: 'b.jpg' } });
    expect(fetchImpl).toHaveBeenCalledWith('https://cdn.example.com/a/b.JPG', expect.objectContaining({ redirect: 'error' }));
  });

  it.each([
    ['http', 'http://cdn.example.com/a.jpg', 'https'],
    ['주소 아님', 'not a url', '형식'],
  ])('%s 는 부르지 않고 사유를 돌려준다', async (_label, url, reason) => {
    const fetchImpl = jest.fn();
    const result = await fetchTemplateImage(url, { fetchImpl: fetchImpl as unknown as typeof fetch });
    expect(result.ok).toBe(false);
    expect(!result.ok && result.reason).toContain(reason);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('네트워크 실패 · 리다이렉트 거부는 던지지 않고 사유로', async () => {
    const fetchImpl = jest.fn(async () => {
      throw new TypeError('fetch failed');
    });
    const result = await fetchTemplateImage('https://cdn.example.com/a.jpg', { fetchImpl: fetchImpl as unknown as typeof fetch });
    expect(result).toEqual({ ok: false, reason: '헤더 이미지를 내려받지 못했습니다: fetch failed' });
  });

  it('Content-Length 가 없어도 받은 크기로 상한을 본다', async () => {
    const fetchImpl = jest.fn(async () => new Response(new Uint8Array(4096).fill(0xff), { status: 200 }));
    const result = await fetchTemplateImage('https://cdn.example.com/a.jpg', {
      fetchImpl: fetchImpl as unknown as typeof fetch,
      maxBytes: 1024,
    });
    expect(result.ok).toBe(false);
  });

  it('기본 상한은 5MB', () => {
    expect(TEMPLATE_IMAGE_MAX_BYTES).toBe(5 * 1024 * 1024);
  });

  it('파일명의 잘못된 % 표기 · 확장자 없음도 안전한 이름으로', async () => {
    const fetchImpl = jest.fn(async () => new Response(JPEG, { status: 200 }));
    const bad = await fetchTemplateImage('https://cdn.example.com/%E0%A4%A', { fetchImpl: fetchImpl as unknown as typeof fetch });
    expect(bad.ok && bad.image.fileName).toMatch(/^[A-Za-z0-9._-]+\.jpg$/);
    const empty = await fetchTemplateImage('https://cdn.example.com/', { fetchImpl: fetchImpl as unknown as typeof fetch });
    expect(empty.ok && empty.image.fileName).toBe('header.jpg');
  });
});

describe('uploadTemplateMedia', () => {
  const image = { data: JPEG, mimeType: 'image/jpeg' as const, fileName: 'a.jpg' };
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

  it('graphApiVersion 을 따르고 handle 을 돌려준다', async () => {
    const urls: string[] = [];
    const fetchImpl = (async (url: string) => {
      urls.push(String(url));
      return urls.length === 1 ? json(200, { id: 'upload:abc' }) : json(200, { h: 'H1' });
    }) as unknown as typeof fetch;
    await expect(
      uploadTemplateMedia({ appId: '9', accessToken: 't', graphApiVersion: 'v24.0', image }, fetchImpl),
    ).resolves.toEqual({ ok: true, handle: 'H1' });
    expect(urls[0]).toMatch(/^https:\/\/graph\.facebook\.com\/v24\.0\/9\/uploads\?/);
    expect(urls[1]).toBe('https://graph.facebook.com/v24.0/upload:abc');
  });

  it('handle 이 비면 upload 단계 실패', async () => {
    let n = 0;
    const fetchImpl = (async () => (++n === 1 ? json(200, { id: 'upload:abc' }) : json(200, {}))) as unknown as typeof fetch;
    await expect(uploadTemplateMedia({ appId: '9', accessToken: 't', image }, fetchImpl)).resolves.toMatchObject({
      ok: false,
      step: 'upload',
    });
  });
});
