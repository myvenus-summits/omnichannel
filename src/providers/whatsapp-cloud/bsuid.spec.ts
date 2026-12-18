import { bsuidOfAddress, isBsuid, toWhatsAppUserAddress } from './bsuid';

/** 값은 Meta business-scoped-user-ids 문서 예시 · 형식만 쓴다(실고객 값 아님). */
const BSUID = 'US.13491208655302741918';
const PARENT = 'US.ENT.11815799212886844830';

describe('isBsuid', () => {
  it('국가 2자 + . + 영숫자 · parent(ENT.) 를 BSUID 로 본다', () => {
    expect(isBsuid(BSUID)).toBe(true);
    expect(isBsuid(PARENT)).toBe(true);
    expect(isBsuid('ID.abcDEF123')).toBe(true);
  });

  it('번호 · 빈 값 · 문자열이 아닌 값은 BSUID 가 아니다', () => {
    expect(isBsuid('+12025550142')).toBe(false);
    expect(isBsuid('12025550142')).toBe(false);
    expect(isBsuid('whatsapp:+12025550142')).toBe(false);
    expect(isBsuid('')).toBe(false);
    expect(isBsuid(null)).toBe(false);
    expect(isBsuid(undefined)).toBe(false);
    expect(isBsuid(1349120865)).toBe(false);
  });

  it('바뀐 값은 받지 않는다 — 소문자 국가 · 점 없음 · 앞뒤 공백 · 접두사 · 특수문자', () => {
    expect(isBsuid('us.13491208655302741918')).toBe(false);
    expect(isBsuid('US13491208655302741918')).toBe(false);
    expect(isBsuid(` ${BSUID}`)).toBe(false);
    expect(isBsuid(`${BSUID} `)).toBe(false);
    expect(isBsuid(`whatsapp:${BSUID}`)).toBe(false);
    expect(isBsuid('US.1349-1208')).toBe(false);
    expect(isBsuid('USA.1349')).toBe(false);
    expect(isBsuid('US.')).toBe(false);
  });

  it('본문은 128자까지', () => {
    expect(isBsuid(`US.${'a'.repeat(128)}`)).toBe(true);
    expect(isBsuid(`US.${'a'.repeat(129)}`)).toBe(false);
  });
});

describe('toWhatsAppUserAddress · bsuidOfAddress', () => {
  it('BSUID ↔ whatsapp:<BSUID> — 값을 바꾸지 않는다', () => {
    expect(toWhatsAppUserAddress(BSUID)).toBe(`whatsapp:${BSUID}`);
    expect(toWhatsAppUserAddress(PARENT)).toBe(`whatsapp:${PARENT}`);
    expect(bsuidOfAddress(`whatsapp:${BSUID}`)).toBe(BSUID);
    expect(bsuidOfAddress(BSUID)).toBe(BSUID);
  });

  it('번호 식별자 · BSUID 가 아닌 값은 null', () => {
    expect(toWhatsAppUserAddress('12025550142')).toBeNull();
    expect(toWhatsAppUserAddress(undefined)).toBeNull();
    expect(bsuidOfAddress('whatsapp:+12025550142')).toBeNull();
    expect(bsuidOfAddress('whatsapp:')).toBeNull();
    expect(bsuidOfAddress(null)).toBeNull();
    expect(bsuidOfAddress(42)).toBeNull();
  });
});
