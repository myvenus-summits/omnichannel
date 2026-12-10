import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * `X-Hub-Signature-256: sha256=<hex>` 검증 — 앱 시크릿으로 **받은 본문 바이트**에 HMAC-SHA256.
 *
 * 파싱한 JSON 을 다시 직렬화해 검증하면 공백 · 유니코드 이스케이프가 달라져 깨진다. 그래서 `Buffer` 만
 * 받는다(호스트는 `NestFactory.create(..., { rawBody: true })` 로 `req.rawBody` 를 켜야 한다).
 *
 * 실패는 전부 `false` 다 — 시크릿 없음 · 헤더 없음 · 형식 불일치 · 값 불일치를 가르지 않는다.
 * 이유는 호출부가 로그로 남긴다(`signatureFailureReason`).
 */
export function verifyHubSignature(
  rawBody: Buffer | undefined,
  header: string | string[] | undefined,
  appSecret: string | undefined,
): boolean {
  return signatureFailureReason(rawBody, header, appSecret) === null;
}

/** 검증이 왜 실패했는지. 통과면 `null`. */
export function signatureFailureReason(
  rawBody: Buffer | undefined,
  header: string | string[] | undefined,
  appSecret: string | undefined,
): string | null {
  if (!appSecret) return 'app secret 미설정';
  const value = Array.isArray(header) ? header[0] : header;
  if (!value) return 'x-hub-signature-256 헤더 없음';
  if (!/^sha256=[a-f0-9]{64}$/i.test(value)) return 'x-hub-signature-256 형식 불일치';
  if (!Buffer.isBuffer(rawBody)) return 'rawBody 없음(호스트에서 rawBody: true 필요)';

  const expected = createHmac('sha256', appSecret).update(rawBody).digest();
  const actual = Buffer.from(value.slice('sha256='.length), 'hex');
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
    return '서명 불일치';
  }
  return null;
}

/**
 * 웹훅 등록 때의 GET 챌린지(`hub.mode=subscribe` · `hub.verify_token` · `hub.challenge`).
 *
 * 검증 토큰이 틀리면 답하지 않는다. 아무에게나 답하면 남이 이 엔드포인트를 자기 앱에 등록할 수 있다.
 */
export function answerHubChallenge(
  query: { 'hub.mode'?: unknown; 'hub.verify_token'?: unknown; 'hub.challenge'?: unknown },
  verifyToken: string | undefined,
): string | null {
  if (!verifyToken) return null;
  if (query['hub.mode'] !== 'subscribe') return null;

  const provided = query['hub.verify_token'];
  const challenge = query['hub.challenge'];
  if (typeof provided !== 'string' || typeof challenge !== 'string') return null;

  const a = Buffer.from(provided);
  const b = Buffer.from(verifyToken);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  return challenge;
}
