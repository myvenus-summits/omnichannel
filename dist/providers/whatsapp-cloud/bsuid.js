"use strict";
/**
 * 비즈니스 범위 사용자 id(BSUID) — 번호 대신 고객을 가리키는 Meta 식별자(AXRND-507).
 *
 * 사용자 이름을 켠 고객과 30일 안에 주고받은 적이 없고 연락처에도 없으면 Meta 는 웹훅에서 번호(`from` ·
 * `wa_id`)를 빼고 BSUID(`from_user_id` · `contacts[].user_id`)만 준다. 답장은 `to` 대신 `recipient` 로 보낸다.
 *
 * 모양(Meta business-scoped-user-ids 문서): ISO 3166 alpha-2 국가 코드 + `.` + 영숫자 최대 128자
 * (`US.13491208655302741918`). parent BSUID 는 가운데에 `ENT.` 가 낀다(`US.ENT.11815799212886844830`).
 * 값을 한 글자라도 바꾸면 Meta 가 요청을 거절한다 — 대소문자 · 마침표를 그대로 둔다.
 *
 * 식별자는 Twilio 경로와 같은 `whatsapp:<BSUID>` 로 쓴다. Twilio 도 번호 없는 고객을 `From` 에
 * `whatsapp:<BSUID>` 로 실어 보내 왔다(MD prod `whatsapp:MY.…` · `whatsapp:US.…`) — 공급사를 바꿔도 대화가 이어진다.
 * BSUID 는 비즈니스 포트폴리오마다 다르다. 같은 포트폴리오 안에서 번호 · 메시징 계정을 바꾸면 그대로다.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.isBsuid = isBsuid;
exports.toWhatsAppUserAddress = toWhatsAppUserAddress;
exports.bsuidOfAddress = bsuidOfAddress;
const BSUID_PATTERN = /^[A-Z]{2}\.(?:ENT\.)?[A-Za-z0-9]{1,128}$/;
const ADDRESS_PREFIX = 'whatsapp:';
/** BSUID 모양인가(바꾸지 않은 값 그대로). 타입 가드가 아니다 — 문자열이 BSUID 가 아니어도 문자열이다. */
function isBsuid(value) {
    return typeof value === 'string' && BSUID_PATTERN.test(value);
}
/** BSUID → `whatsapp:<BSUID>`. BSUID 모양이 아니면 `null`. */
function toWhatsAppUserAddress(value) {
    return typeof value === 'string' && isBsuid(value) ? `${ADDRESS_PREFIX}${value}` : null;
}
/** `whatsapp:<BSUID>` → `<BSUID>`. 번호 식별자(`whatsapp:+…`)이거나 BSUID 모양이 아니면 `null`. */
function bsuidOfAddress(address) {
    if (typeof address !== 'string')
        return null;
    const rest = address.startsWith(ADDRESS_PREFIX) ? address.slice(ADDRESS_PREFIX.length) : address;
    return isBsuid(rest) ? rest : null;
}
//# sourceMappingURL=bsuid.js.map