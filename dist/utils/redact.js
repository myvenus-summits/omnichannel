"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.maskIdentifier = maskIdentifier;
exports.maskMessageId = maskMessageId;
exports.redactDigits = redactDigits;
exports.redactError = redactError;
exports.safeFileName = safeFileName;
const node_util_1 = require("node:util");
/**
 * 로그용 식별자 가리기 — 고객 전화번호 · Instagram 사용자 id 를 로그에 그대로 남기지 않는다.
 *
 * 채널 접두어(`whatsapp:` 등)와 끝 4자리만 남긴다. 같은 고객의 로그 줄을 서로 잇는 데는 끝자리로 충분하고,
 * 전체 값이 필요하면 메시지 · 대화 id 로 DB 에서 찾는다.
 *
 * - `whatsapp:+12025550142` → `whatsapp:+*******0142`
 * - `17841400000000000` → `*************0000`
 */
function maskIdentifier(value) {
    if (value === null || value === undefined || value === '')
        return '-';
    const match = /^([a-z]+:)?(\+)?(.*)$/i.exec(value);
    const prefix = `${match?.[1] ?? ''}${match?.[2] ?? ''}`;
    const body = match?.[3] ?? value;
    if (body.length <= 4)
        return `${prefix}${'*'.repeat(body.length)}`;
    return `${prefix}${'*'.repeat(body.length - 4)}${body.slice(-4)}`;
}
/**
 * 로그에 실을 공급사 메시지 id — Cloud API 의 `wamid.` 는 base64 안에 고객 번호를 담고 있어 끝 12자리만 남긴다.
 *
 * 12자리면 메시지끼리 구분되고 번호는 나오지 않는다(8자리는 가끔 겹친다). 전체 id 는 끝자리로 DB 에서 찾는다.
 * 번호가 들어 있지 않은 id(Twilio SID · Instagram mid · `local-…`)는 그대로 둔다 — 공급사 콘솔에서 찾을 때 쓴다.
 *
 * - `wamid.HQsxMjAyNTU1MDE0MhUCABEYEjNFQjBBMUIyQzNENEU1RjZBNwA=` → `wamid.…NEU1RjZBNwA=`
 */
function maskMessageId(id) {
    if (id === null || id === undefined || id === '')
        return '-';
    const text = String(id);
    // SID 가 빠진 Twilio 요청에 어댑터가 만드는 id(`wa-fallback-<From>-<To>`)는 번호를 그대로 담는다.
    if (text.startsWith('wa-fallback-'))
        return redactDigits(text);
    const match = /^(wamid\.)(.*)$/is.exec(text);
    if (!match || match[2].length <= 12)
        return text;
    return `${match[1]}…${match[2].slice(-12)}`;
}
/**
 * 로그에 실을 남의 문자열(호스트 훅이 던진 오류 메시지 등)에서 번호처럼 보이는 숫자열(8자리 이상)을 끝 4자리만
 * 남기고 가린다 — 호스트 오류 메시지에 고객 번호가 실려 와도 패키지 로그에는 남기지 않는다. 기본 300자에서 자른다.
 * 국가번호가 붙은 번호는 8자리 이상이고, 공급사 오류 코드는 7자리까지라(Meta `131047` · `error_subcode` `2534022`) 남는다.
 *
 * - `write failed for whatsapp:+12025550142` → `write failed for whatsapp:+*******0142`
 */
function redactDigits(text, maxLength = 300) {
    const masked = text.replace(/\d{8,}/g, (digits) => `${'*'.repeat(digits.length - 4)}${digits.slice(-4)}`);
    return masked.length > maxLength ? `${masked.slice(0, maxLength)}…` : masked;
}
/**
 * 로그에 실을 실패 원인 — Error 는 stack, 공급사가 준 오류 객체는 펼쳐서 남기되 번호는 가린다. 공급사 오류
 * 문구에는 수신 번호가 실려 온다(Twilio `The 'To' number whatsapp:+… is not a valid phone number`).
 *
 * `logger.error(문구, error)` 처럼 오류를 그대로 넘기면 Nest 가 메시지를 전부 찍는다 — 이 함수를 거친다.
 */
function redactError(error) {
    if (error instanceof Error)
        return redactDigits(error.stack ?? error.message, 4000);
    // inspect 는 순환 참조에도 던지지 않는다 — 이 함수는 던지면 안 되는 catch 안에서 불린다.
    return redactDigits(typeof error === 'string' ? error : (0, node_util_1.inspect)(error, { depth: 4, breakLength: Infinity }), 4000);
}
/**
 * 고객이 정한 파일명 → 호스트에 넘길 값. 경로 구분자 · 제어문자를 빼고 이름만, 200자까지.
 * 호스트가 저장소 키를 이 값으로 만들어도 경로를 벗어나지 않게 한다.
 */
function safeFileName(name) {
    if (!name)
        return undefined;
    const base = name.split(/[\\/]/).pop() ?? '';
    // eslint-disable-next-line no-control-regex
    const cleaned = base.replace(/[\u0000-\u001f\u007f]/g, '').replace(/^\.+/, '').trim().slice(0, 200);
    return cleaned || undefined;
}
//# sourceMappingURL=redact.js.map