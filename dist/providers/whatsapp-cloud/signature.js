"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.verifyHubSignature = verifyHubSignature;
exports.signatureFailureReason = signatureFailureReason;
exports.answerHubChallenge = answerHubChallenge;
const node_crypto_1 = require("node:crypto");
/**
 * `X-Hub-Signature-256: sha256=<hex>` 검증 — 앱 시크릿으로 **받은 본문 바이트**에 HMAC-SHA256.
 *
 * 파싱한 JSON 을 다시 직렬화해 검증하면 공백 · 유니코드 이스케이프가 달라져 깨진다. 그래서 `Buffer` 만
 * 받는다(호스트는 `NestFactory.create(..., { rawBody: true })` 로 `req.rawBody` 를 켜야 한다).
 *
 * 실패는 전부 `false` 다 — 시크릿 없음 · 헤더 없음 · 형식 불일치 · 값 불일치를 가르지 않는다.
 * 이유는 호출부가 로그로 남긴다(`signatureFailureReason`).
 */
function verifyHubSignature(rawBody, header, appSecret) {
    return signatureFailureReason(rawBody, header, appSecret) === null;
}
/** 검증이 왜 실패했는지. 통과면 `null`. */
function signatureFailureReason(rawBody, header, appSecret) {
    if (!appSecret)
        return 'app secret 미설정';
    const value = Array.isArray(header) ? header[0] : header;
    if (!value)
        return 'x-hub-signature-256 헤더 없음';
    if (!/^sha256=[a-f0-9]{64}$/i.test(value))
        return 'x-hub-signature-256 형식 불일치';
    if (!Buffer.isBuffer(rawBody))
        return 'rawBody 없음(호스트에서 rawBody: true 필요)';
    const expected = (0, node_crypto_1.createHmac)('sha256', appSecret).update(rawBody).digest();
    const actual = Buffer.from(value.slice('sha256='.length), 'hex');
    if (expected.length !== actual.length || !(0, node_crypto_1.timingSafeEqual)(expected, actual)) {
        return '서명 불일치';
    }
    return null;
}
/**
 * 웹훅 등록 때의 GET 챌린지(`hub.mode=subscribe` · `hub.verify_token` · `hub.challenge`).
 *
 * 검증 토큰이 틀리면 답하지 않는다. 아무에게나 답하면 남이 이 엔드포인트를 자기 앱에 등록할 수 있다.
 */
function answerHubChallenge(query, verifyToken) {
    if (!verifyToken)
        return null;
    if (query['hub.mode'] !== 'subscribe')
        return null;
    const provided = query['hub.verify_token'];
    const challenge = query['hub.challenge'];
    if (typeof provided !== 'string' || typeof challenge !== 'string')
        return null;
    const a = Buffer.from(provided);
    const b = Buffer.from(verifyToken);
    if (a.length !== b.length || !(0, node_crypto_1.timingSafeEqual)(a, b))
        return null;
    return challenge;
}
//# sourceMappingURL=signature.js.map