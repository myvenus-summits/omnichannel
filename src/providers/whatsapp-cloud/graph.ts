/**
 * WhatsApp Cloud API(Graph) 호출의 공통 부분.
 *
 * 이 폴더(`src/providers/whatsapp-cloud/`)는 Nest · DB · 호스트 설정에 기대지 않는다. 입력은 인자로만
 * 받고 결과는 값으로 돌려준다. SaaS CRM(summits-crm `packages/channel-providers`)이 재개되면 이 폴더를
 * 그대로 떼어 공용 패키지로 옮길 수 있게 하려는 경계다(AXRND-188 결정 12-10).
 */

export const DEFAULT_GRAPH_API_VERSION = 'v27.0';

const GRAPH_HOST = 'https://graph.facebook.com';

/** 호출 하나의 상한. Meta 는 발송 응답을 보통 1초 안에 준다. 10초면 장애로 본다. */
export const GRAPH_TIMEOUT_MS = 10_000;

/** 연결이 맺어지지 않은 호출을 다시 시도하기 전에 쉬는 시간. */
export const GRAPH_CONNECT_RETRY_DELAY_MS = 300;

/**
 * 첫 시도가 이보다 늦게 실패했으면 다시 시도하지 않는다. 남은 시간이 모자라면 두 번째 요청을 Meta 가 받은 뒤
 * 응답 전에 상한이 끝나 '보냈는데 실패'로 남고, 호스트가 다시 보내면 중복 발송이 된다.
 */
export const GRAPH_CONNECT_RETRY_WINDOW_MS = GRAPH_TIMEOUT_MS / 2;

export function graphRoot(version: string = DEFAULT_GRAPH_API_VERSION): string {
  return `${GRAPH_HOST}/${version}`;
}

/** Graph 오류 응답의 `error` 객체 중 우리가 읽는 부분. */
export interface GraphError {
  code?: number;
  error_subcode?: number;
  message?: string;
  type?: string;
  error_data?: { details?: string };
  /** 사람이 읽을 사유(템플릿 생성 거부 등). 있으면 `message` 보다 낫다. */
  error_user_title?: string;
  error_user_msg?: string;
  fbtrace_id?: string;
}

export interface GraphResponse<T> {
  ok: boolean;
  httpStatus: number;
  body: T | null;
  error: GraphError | null;
  /** 연결이 맺어지지 않아 한 번 다시 시도했으면 첫 시도의 오류. */
  retriedAfter?: string;
}

interface NetworkErrorLike {
  message?: unknown;
  code?: unknown;
  syscall?: unknown;
  cause?: unknown;
  errors?: unknown;
}

const asErrorLike = (value: unknown): NetworkErrorLike | null =>
  typeof value === 'object' && value !== null ? value : null;

/** `fetch` 가 감싼 원인. 주소를 여러 개 시도했으면(`AggregateError`) 시도마다 하나씩이다. */
function networkCauses(error: unknown): NetworkErrorLike[] {
  const cause = asErrorLike(asErrorLike(error)?.cause);
  if (!cause) return [];
  const attempts = Array.isArray(cause.errors) ? cause.errors : [];
  return attempts.length > 0 ? attempts.map((attempt) => asErrorLike(attempt) ?? {}) : [cause];
}

/**
 * 연결이 맺어지지 않아 요청이 나가지 않은 오류인가(AXRND-509). 다시 보내도 중복 발송이 없다.
 *
 * 요청이 나간 뒤 끊긴 오류(`ECONNRESET` · `UND_ERR_SOCKET`)와 시간 초과(`TimeoutError`)는 Meta 가 받았을 수
 * 있어 false 다. 모르는 모양도 false 다.
 */
function isConnectFailure(error: unknown): boolean {
  const causes = networkCauses(error);
  return (
    causes.length > 0 &&
    causes.every(
      ({ syscall }) => syscall === 'connect' || syscall === 'getaddrinfo',
    )
  );
}

/** `fetch failed` 만으로는 원인을 알 수 없어 코드를 붙인다 — `fetch failed (ETIMEDOUT, ENETUNREACH)`. */
function describeNetworkError(error: unknown): string {
  const raw = asErrorLike(error)?.message;
  const message = typeof raw === 'string' && raw !== '' ? raw : 'Graph 호출 실패';
  const codes = networkCauses(error)
    .map(({ code }) => code)
    .filter((code): code is string => typeof code === 'string' && code !== '');
  return codes.length > 0 ? `${message} (${[...new Set(codes)].join(', ')})` : message;
}

/**
 * Graph 를 부르고 JSON 을 읽는다. 네트워크 실패 · 시간 초과도 던지지 않고 `ok: false` 로 돌려준다 —
 * 발송 실패는 예외가 아니라 결과다(호출부가 `SendMessageResult` 로 접는다).
 *
 * 연결이 맺어지지 않은 실패만 한 번 다시 시도한다(`isConnectFailure` · `GRAPH_CONNECT_RETRY_WINDOW_MS`). 두 시도가
 * `GRAPH_TIMEOUT_MS` 하나를 나눠 쓴다.
 */
export async function callGraph<T>(
  url: string,
  init: {
    method?: 'GET' | 'POST' | 'DELETE';
    accessToken: string;
    /** JSON 으로 보낸다. */
    body?: unknown;
    /** 바이트 그대로 보낸다(Resumable Upload 2단계). `body` 와 같이 쓰지 않는다. */
    rawBody?: Uint8Array;
    headers?: Record<string, string>;
    /** Resumable Upload 문서는 `OAuth` 를 쓴다. @default 'Bearer' */
    authScheme?: 'Bearer' | 'OAuth';
  },
  fetchImpl: typeof fetch = fetch,
): Promise<GraphResponse<T>> {
  const startedAt = Date.now();
  const signal = AbortSignal.timeout(GRAPH_TIMEOUT_MS);
  const send = () =>
    fetchImpl(url, {
      method: init.method ?? 'GET',
      headers: {
        ...init.headers,
        authorization: `${init.authScheme ?? 'Bearer'} ${init.accessToken}`,
        ...(init.body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
      ...(init.rawBody === undefined ? {} : { body: init.rawBody }),
      signal,
    });

  let retriedAfter: string | undefined;
  let response: Response;
  try {
    response = await send().catch(async (error: unknown) => {
      if (!isConnectFailure(error) || Date.now() - startedAt > GRAPH_CONNECT_RETRY_WINDOW_MS) throw error;
      retriedAfter = describeNetworkError(error);
      await new Promise((resolve) => setTimeout(resolve, GRAPH_CONNECT_RETRY_DELAY_MS));
      return send();
    });
  } catch (error) {
    return {
      ok: false,
      httpStatus: 0,
      body: null,
      error: { message: describeNetworkError(error) },
      ...(retriedAfter === undefined ? {} : { retriedAfter }),
    };
  }
  const retried = retriedAfter === undefined ? {} : { retriedAfter };

  const parsed = (await response.json().catch(() => null)) as
    | (T & { error?: GraphError })
    | null;
  const error = parsed && typeof parsed === 'object' && parsed.error ? parsed.error : null;

  if (!response.ok || error) {
    return {
      ok: false,
      httpStatus: response.status,
      body: null,
      error: error ?? { message: `HTTP ${response.status}` },
      ...retried,
    };
  }
  return { ok: true, httpStatus: response.status, body: parsed, error: null, ...retried };
}

/**
 * Graph 오류를 기존 Twilio 경로와 같은 문자열 모양(`[코드] 메시지`)으로 접는다. 호스트 일부가 이
 * 모양에서 코드를 꺼내 쓰므로 모양을 바꾸지 않는다.
 */
export function formatGraphError(error: GraphError | null): string {
  if (!error) return 'Unknown error';
  const detail = error.error_data?.details;
  const message = [error.message, detail].filter((part) => !!part).join(' — ');
  return error.code !== undefined ? `[${error.code}] ${message}` : message || 'Unknown error';
}
