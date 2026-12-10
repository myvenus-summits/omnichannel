"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.isMetaMediaUrl = isMetaMediaUrl;
exports.downloadWhatsAppMedia = downloadWhatsAppMedia;
const graph_1 = require("./graph");
/** 수신 미디어 다운로드 URL 이 올 수 있는 Meta 도메인. 이 밖이면 토큰을 싣지 않는다. */
const META_MEDIA_HOST_SUFFIXES = ['.fbsbx.com', '.facebook.com', '.fbcdn.net', '.whatsapp.net'];
function isMetaMediaUrl(url) {
    let parsed;
    try {
        parsed = new URL(url);
    }
    catch {
        return false;
    }
    if (parsed.protocol !== 'https:')
        return false;
    const host = parsed.hostname.toLowerCase();
    return META_MEDIA_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix));
}
/** Meta 문서상 수신 미디어 상한(문서 100MB). 그보다 크면 받지 않는다 — 메모리 보호. */
const MAX_MEDIA_BYTES = 100 * 1024 * 1024;
/**
 * 수신 미디어 내려받기. Cloud API 는 URL 이 아니라 id 를 준다 — `GET /{media_id}` 로 URL 을 묻고,
 * 그 URL 도 토큰을 붙여야 열린다(두 번 호출이 규격이다). URL 은 5분 뒤 만료된다.
 *
 * 실패는 `null` 이다(만료 · 삭제 · 권한 · 네트워크). 호출부가 미디어 없이 메시지를 저장한다.
 */
async function downloadWhatsAppMedia(mediaId, accessToken, options = {}) {
    const fetchImpl = options.fetchImpl ?? fetch;
    const maxBytes = options.maxBytes ?? MAX_MEDIA_BYTES;
    const lookup = await (0, graph_1.callGraph)(`${(0, graph_1.graphRoot)(options.graphApiVersion)}/${encodeURIComponent(mediaId)}`, { accessToken }, fetchImpl);
    const url = lookup.body?.url;
    if (!lookup.ok || typeof url !== 'string' || url === '')
        return null;
    // URL 은 Meta 응답에서 온다. 토큰을 헤더에 싣기 전에 https · Meta 도메인인지 본다.
    if (!isMetaMediaUrl(url))
        return null;
    let response;
    try {
        response = await fetchImpl(url, {
            headers: { authorization: `Bearer ${accessToken}` },
            signal: AbortSignal.timeout(graph_1.GRAPH_TIMEOUT_MS * 2),
        });
    }
    catch {
        return null;
    }
    if (!response.ok)
        return null;
    const declared = Number(response.headers.get('content-length'));
    if (Number.isFinite(declared) && declared > maxBytes)
        return null;
    const data = await readCapped(response, maxBytes);
    if (!data)
        return null;
    const lookupMime = typeof lookup.body?.mime_type === 'string' ? lookup.body.mime_type : undefined;
    return {
        data,
        mimeType: response.headers.get('content-type') ?? lookupMime ?? 'application/octet-stream',
    };
}
/**
 * 본문을 상한까지만 읽는다. content-length 가 없는(chunked) 응답도 상한을 넘는 순간 읽기를 멈춘다 —
 * 다 받은 뒤에 버리면 상한만큼 메모리를 이미 쓴 뒤다. 실패 · 초과는 `null`.
 */
async function readCapped(response, maxBytes) {
    try {
        if (!response.body) {
            const whole = Buffer.from(await response.arrayBuffer());
            return whole.length > maxBytes ? null : whole;
        }
        const reader = response.body.getReader();
        const chunks = [];
        let total = 0;
        for (;;) {
            const { done, value } = await reader.read();
            if (done)
                break;
            total += value.byteLength;
            if (total > maxBytes) {
                await reader.cancel().catch(() => undefined);
                return null;
            }
            chunks.push(value);
        }
        return Buffer.concat(chunks, total);
    }
    catch {
        return null;
    }
}
//# sourceMappingURL=media.js.map