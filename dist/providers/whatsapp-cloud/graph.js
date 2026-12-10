"use strict";
/**
 * WhatsApp Cloud API(Graph) 호출의 공통 부분.
 *
 * 이 폴더(`src/providers/whatsapp-cloud/`)는 Nest · DB · 호스트 설정에 기대지 않는다. 입력은 인자로만
 * 받고 결과는 값으로 돌려준다. SaaS CRM(summits-crm `packages/channel-providers`)이 재개되면 이 폴더를
 * 그대로 떼어 공용 패키지로 옮길 수 있게 하려는 경계다(AXRND-188 결정 12-10).
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.GRAPH_TIMEOUT_MS = exports.DEFAULT_GRAPH_API_VERSION = void 0;
exports.graphRoot = graphRoot;
exports.callGraph = callGraph;
exports.formatGraphError = formatGraphError;
exports.DEFAULT_GRAPH_API_VERSION = 'v21.0';
const GRAPH_HOST = 'https://graph.facebook.com';
/** 호출 하나의 상한. Meta 는 발송 응답을 보통 1초 안에 준다. 10초면 장애로 본다. */
exports.GRAPH_TIMEOUT_MS = 10_000;
function graphRoot(version = exports.DEFAULT_GRAPH_API_VERSION) {
    return `${GRAPH_HOST}/${version}`;
}
/**
 * Graph 를 부르고 JSON 을 읽는다. 네트워크 실패 · 시간 초과도 던지지 않고 `ok: false` 로 돌려준다 —
 * 발송 실패는 예외가 아니라 결과다(호출부가 `SendMessageResult` 로 접는다).
 */
async function callGraph(url, init, fetchImpl = fetch) {
    let response;
    try {
        response = await fetchImpl(url, {
            method: init.method ?? 'GET',
            headers: {
                ...init.headers,
                authorization: `${init.authScheme ?? 'Bearer'} ${init.accessToken}`,
                ...(init.body === undefined ? {} : { 'content-type': 'application/json' }),
            },
            ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
            ...(init.rawBody === undefined ? {} : { body: init.rawBody }),
            signal: AbortSignal.timeout(exports.GRAPH_TIMEOUT_MS),
        });
    }
    catch (error) {
        return {
            ok: false,
            httpStatus: 0,
            body: null,
            error: { message: error instanceof Error ? error.message : 'Graph 호출 실패' },
        };
    }
    const parsed = (await response.json().catch(() => null));
    const error = parsed && typeof parsed === 'object' && parsed.error ? parsed.error : null;
    if (!response.ok || error) {
        return {
            ok: false,
            httpStatus: response.status,
            body: null,
            error: error ?? { message: `HTTP ${response.status}` },
        };
    }
    return { ok: true, httpStatus: response.status, body: parsed, error: null };
}
/**
 * Graph 오류를 기존 Twilio 경로와 같은 문자열 모양(`[코드] 메시지`)으로 접는다. 호스트 일부가 이
 * 모양에서 코드를 꺼내 쓰므로 모양을 바꾸지 않는다.
 */
function formatGraphError(error) {
    if (!error)
        return 'Unknown error';
    const detail = error.error_data?.details;
    const message = [error.message, detail].filter((part) => !!part).join(' — ');
    return error.code !== undefined ? `[${error.code}] ${message}` : message || 'Unknown error';
}
//# sourceMappingURL=graph.js.map