import { createHmac } from 'crypto';
import { answerHubChallenge, signatureFailureReason, verifyHubSignature } from './signature';

const SECRET = 'test-app-secret';
const body = Buffer.from('{"object":"whatsapp_business_account","entry":[]}');
const sign = (b: Buffer, secret = SECRET) => `sha256=${createHmac('sha256', secret).update(b).digest('hex')}`;

describe('verifyHubSignature · signatureFailureReason', () => {
  it('맞는 서명은 통과', () => {
    expect(verifyHubSignature(body, sign(body), SECRET)).toBe(true);
    expect(signatureFailureReason(body, sign(body), SECRET)).toBeNull();
  });

  it('헤더가 배열로 와도 첫 값을 쓴다', () => {
    expect(verifyHubSignature(body, [sign(body), 'sha256=00'], SECRET)).toBe(true);
  });

  it.each([
    ['시크릿 없음', body, sign(body), undefined, 'app secret 미설정'],
    ['빈 시크릿', body, sign(body), '', 'app secret 미설정'],
    ['헤더 없음', body, undefined, SECRET, '헤더 없음'],
    ['형식 불일치(sha1)', body, 'sha1=abc', SECRET, '형식 불일치'],
    ['형식 불일치(길이)', body, 'sha256=abcd', SECRET, '형식 불일치'],
    ['rawBody 없음', undefined, sign(body), SECRET, 'rawBody 없음'],
    ['다른 시크릿', body, sign(body, 'other'), SECRET, '서명 불일치'],
    ['본문 변조', Buffer.from('{"object":"x"}'), sign(body), SECRET, '서명 불일치'],
  ])('%s → 실패', (_label, raw, header, secret, reason) => {
    expect(verifyHubSignature(raw as Buffer | undefined, header, secret)).toBe(false);
    expect(signatureFailureReason(raw as Buffer | undefined, header, secret)).toContain(reason);
  });

  it('빈 본문도 서명이 맞으면 통과(경계)', () => {
    const empty = Buffer.alloc(0);
    expect(verifyHubSignature(empty, sign(empty), SECRET)).toBe(true);
  });
});

describe('answerHubChallenge', () => {
  const ok = { 'hub.mode': 'subscribe', 'hub.verify_token': 'tok', 'hub.challenge': '42' };

  it('토큰이 맞으면 challenge', () => {
    expect(answerHubChallenge(ok, 'tok')).toBe('42');
  });

  it('토큰이 틀리거나 길이가 다르면 null', () => {
    expect(answerHubChallenge({ ...ok, 'hub.verify_token': 'tox' }, 'tok')).toBeNull();
    expect(answerHubChallenge({ ...ok, 'hub.verify_token': 'tokk' }, 'tok')).toBeNull();
  });

  it('설정된 토큰이 없으면 빈 토큰 요청에도 답하지 않는다', () => {
    expect(answerHubChallenge({ ...ok, 'hub.verify_token': '' }, '')).toBeNull();
    expect(answerHubChallenge(ok, undefined)).toBeNull();
  });

  it('mode 가 다르거나 값이 문자열이 아니면 null', () => {
    expect(answerHubChallenge({ ...ok, 'hub.mode': 'unsubscribe' }, 'tok')).toBeNull();
    expect(answerHubChallenge({ ...ok, 'hub.challenge': ['42'] }, 'tok')).toBeNull();
    expect(answerHubChallenge({ ...ok, 'hub.verify_token': ['tok'] }, 'tok')).toBeNull();
  });
});
