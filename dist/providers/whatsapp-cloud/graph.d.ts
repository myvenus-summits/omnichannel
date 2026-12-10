/**
 * WhatsApp Cloud API(Graph) 호출의 공통 부분.
 *
 * 이 폴더(`src/providers/whatsapp-cloud/`)는 Nest · DB · 호스트 설정에 기대지 않는다. 입력은 인자로만
 * 받고 결과는 값으로 돌려준다. SaaS CRM(summits-crm `packages/channel-providers`)이 재개되면 이 폴더를
 * 그대로 떼어 공용 패키지로 옮길 수 있게 하려는 경계다(AXRND-188 결정 12-10).
 */
export declare const DEFAULT_GRAPH_API_VERSION = "v21.0";
/** 호출 하나의 상한. Meta 는 발송 응답을 보통 1초 안에 준다. 10초면 장애로 본다. */
export declare const GRAPH_TIMEOUT_MS = 10000;
export declare function graphRoot(version?: string): string;
/** Graph 오류 응답의 `error` 객체 중 우리가 읽는 부분. */
export interface GraphError {
    code?: number;
    error_subcode?: number;
    message?: string;
    type?: string;
    error_data?: {
        details?: string;
    };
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
}
/**
 * Graph 를 부르고 JSON 을 읽는다. 네트워크 실패 · 시간 초과도 던지지 않고 `ok: false` 로 돌려준다 —
 * 발송 실패는 예외가 아니라 결과다(호출부가 `SendMessageResult` 로 접는다).
 */
export declare function callGraph<T>(url: string, init: {
    method?: 'GET' | 'POST' | 'DELETE';
    accessToken: string;
    /** JSON 으로 보낸다. */
    body?: unknown;
    /** 바이트 그대로 보낸다(Resumable Upload 2단계). `body` 와 같이 쓰지 않는다. */
    rawBody?: Uint8Array;
    headers?: Record<string, string>;
    /** Resumable Upload 문서는 `OAuth` 를 쓴다. @default 'Bearer' */
    authScheme?: 'Bearer' | 'OAuth';
}, fetchImpl?: typeof fetch): Promise<GraphResponse<T>>;
/**
 * Graph 오류를 기존 Twilio 경로와 같은 문자열 모양(`[코드] 메시지`)으로 접는다. 호스트 일부가 이
 * 모양에서 코드를 꺼내 쓰므로 모양을 바꾸지 않는다.
 */
export declare function formatGraphError(error: GraphError | null): string;
//# sourceMappingURL=graph.d.ts.map