import { createServer, type AddressInfo, type Server, type Socket } from 'node:net';
import { callGraph, GRAPH_CONNECT_RETRY_WINDOW_MS } from './graph';

const URL_ = 'https://graph.facebook.com/v27.0/1/messages';
const INIT = { method: 'POST' as const, accessToken: 't', body: { to: '12025550142' } };
const ok = () => new Response(JSON.stringify({ messages: [{ id: 'wamid.1' }] }), { status: 200 });

/** node:24 의 `fetch` 가 던지는 모양 — 12-30 에 같은 이미지에서 캡처했다(AXRND-509). */
const fetchFailed = (cause: unknown) => Object.assign(new TypeError('fetch failed'), { cause });
const sysError = (code: string, syscall?: string) =>
  Object.assign(new Error(code), { code, ...(syscall ? { syscall } : {}) });
const attempts = (...errors: unknown[]) =>
  fetchFailed(Object.assign(new Error('aggregate'), { name: 'AggregateError', code: 'ETIMEDOUT', errors }));
const connectFailure = () => attempts(sysError('ETIMEDOUT', 'connect'), sysError('ENETUNREACH', 'connect'));

describe('callGraph — 연결 실패 재시도 (AXRND-509)', () => {
  it('한 번에 되면 다시 부르지 않고 retriedAfter 도 없다', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(ok());
    const result = await callGraph(URL_, INIT, fetchImpl);
    expect(result).toMatchObject({ ok: true, httpStatus: 200 });
    expect(result).not.toHaveProperty('retriedAfter');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['IPv4 시간 초과 + IPv6 없음', connectFailure(), 'fetch failed (ETIMEDOUT, ENETUNREACH)'],
    ['연결 거부', fetchFailed(sysError('ECONNREFUSED', 'connect')), 'fetch failed (ECONNREFUSED)'],
    ['DNS 실패', fetchFailed(sysError('EAI_AGAIN', 'getaddrinfo')), 'fetch failed (EAI_AGAIN)'],
  ])('%s — 같은 요청을 한 번 다시 보내고 성공으로 돌려준다', async (_name, error, retriedAfter) => {
    const fetchImpl = jest.fn().mockRejectedValueOnce(error).mockResolvedValueOnce(ok());
    const result = await callGraph(URL_, INIT, fetchImpl);
    expect(result).toMatchObject({ ok: true, body: { messages: [{ id: 'wamid.1' }] }, retriedAfter });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    const [first, second] = fetchImpl.mock.calls as Array<[string, RequestInit]>;
    expect(second[0]).toBe(first[0]);
    expect(second[1].body).toBe(first[1].body);
    // 시간 상한은 두 시도가 나눠 쓴다 — 재시도가 상한을 두 배로 늘리지 않는다.
    expect(second[1].signal).toBe(first[1].signal);
  });

  it('두 번째도 연결되지 않으면 거기서 멈추고 원인 코드를 돌려준다', async () => {
    const fetchImpl = jest.fn().mockImplementation(() => Promise.reject(connectFailure()));
    await expect(callGraph(URL_, INIT, fetchImpl)).resolves.toEqual({
      ok: false,
      httpStatus: 0,
      body: null,
      error: { message: 'fetch failed (ETIMEDOUT, ENETUNREACH)' },
      retriedAfter: 'fetch failed (ETIMEDOUT, ENETUNREACH)',
    });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  describe('첫 실패까지 걸린 시간', () => {
    afterEach(() => jest.restoreAllMocks());
    it.each([
      ['창 안(경계)', GRAPH_CONNECT_RETRY_WINDOW_MS, 2],
      ['창 밖', GRAPH_CONNECT_RETRY_WINDOW_MS + 1, 1],
    ])('%s — %dms 뒤 실패하면 요청은 %d번', async (_name, elapsed, calls) => {
      const base = Date.now();
      jest.spyOn(Date, 'now').mockReturnValueOnce(base).mockReturnValue(base + elapsed);
      const fetchImpl = jest.fn().mockRejectedValueOnce(connectFailure()).mockResolvedValue(ok());
      const result = await callGraph(URL_, INIT, fetchImpl);
      expect(fetchImpl).toHaveBeenCalledTimes(calls);
      if (calls === 1) {
        // 응답을 기다릴 시간이 모자라면 원인 코드를 그대로 돌려준다.
        expect(result).toMatchObject({ ok: false, error: { message: 'fetch failed (ETIMEDOUT, ENETUNREACH)' } });
        expect(result).not.toHaveProperty('retriedAfter');
      } else {
        expect(result.ok).toBe(true);
      }
    });
  });

  it('다시 보낸 요청이 Graph 오류면 그 오류를 돌려준다', async () => {
    const fetchImpl = jest
      .fn()
      .mockRejectedValueOnce(connectFailure())
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: { code: 131049, message: 'm' } }), { status: 400 }));
    await expect(callGraph(URL_, INIT, fetchImpl)).resolves.toMatchObject({
      ok: false,
      httpStatus: 400,
      error: { code: 131049 },
      retriedAfter: expect.stringContaining('ETIMEDOUT'),
    });
  });

  it.each([
    ['요청 뒤 소켓이 닫힘', fetchFailed(sysError('UND_ERR_SOCKET')), 'fetch failed (UND_ERR_SOCKET)'],
    ['읽다가 끊김', fetchFailed(sysError('ECONNRESET', 'read')), 'fetch failed (ECONNRESET)'],
    ['읽기 시간 초과', fetchFailed(sysError('ETIMEDOUT', 'read')), 'fetch failed (ETIMEDOUT)'],
    ['undici 연결 시간 초과(기본값은 호출 상한과 같은 10초라 남는 시간이 없다)', fetchFailed(sysError('UND_ERR_CONNECT_TIMEOUT')), 'fetch failed (UND_ERR_CONNECT_TIMEOUT)'],
    ['syscall 없는 끊김', fetchFailed(sysError('ECONNRESET')), 'fetch failed (ECONNRESET)'],
    ['연결 실패가 아닌 것이 섞임', attempts(sysError('ETIMEDOUT', 'connect'), sysError('ECONNRESET', 'read')), 'fetch failed (ETIMEDOUT, ECONNRESET)'],
    ['시도 목록에 모르는 값', attempts(sysError('ETIMEDOUT', 'connect'), null), 'fetch failed (ETIMEDOUT)'],
    ['원인 없음', new TypeError('fetch failed'), 'fetch failed'],
    ['시간 초과', new DOMException('The operation was aborted due to timeout', 'TimeoutError'), 'The operation was aborted due to timeout'],
    ['Error 가 아닌 값', 'boom', 'Graph 호출 실패'],
  ])('%s — 다시 보내지 않는다', async (_name, error, message) => {
    const fetchImpl = jest.fn().mockRejectedValue(error);
    const result = await callGraph(URL_, INIT, fetchImpl);
    expect(result).toEqual({ ok: false, httpStatus: 0, body: null, error: { message } });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('HTTP 오류 응답은 다시 보내지 않는다', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(new Response('bad', { status: 503 }));
    await expect(callGraph(URL_, INIT, fetchImpl)).resolves.toMatchObject({ ok: false, httpStatus: 503 });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  describe('실제 소켓', () => {
    let server: Server;
    const listen = (onData: (socket: Socket) => void) =>
      new Promise<number>((resolve) => {
        server = createServer((socket) => {
          socket.on('error', () => undefined);
          socket.once('data', () => onData(socket));
        }).listen(0, '127.0.0.1', () => resolve((server.address() as AddressInfo).port));
      });
    const close = () => new Promise((resolve) => server.close(resolve));

    it.each([
      ['닫힘', (socket: Socket) => socket.destroy()],
      ['리셋', (socket: Socket) => socket.resetAndDestroy()],
    ])('서버가 요청을 받은 뒤 %s — 요청은 한 번만 나간다', async (_name, drop) => {
      let received = 0;
      const port = await listen((socket) => {
        received += 1;
        drop(socket);
      });
      const result = await callGraph(`http://127.0.0.1:${port}/`, INIT);
      await close();
      expect(result.ok).toBe(false);
      expect(result).not.toHaveProperty('retriedAfter');
      expect(received).toBe(1);
    });

    it('닫힌 포트는 연결 실패로 보고 한 번 다시 시도한다', async () => {
      const port = await listen(() => undefined);
      await close();
      const fetchImpl = jest.fn(fetch);
      const result = await callGraph(`http://127.0.0.1:${port}/`, INIT, fetchImpl);
      expect(result).toMatchObject({ ok: false, error: { message: 'fetch failed (ECONNREFUSED)' } });
      expect(fetchImpl).toHaveBeenCalledTimes(2);
    });
  });
});
