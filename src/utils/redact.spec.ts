import { maskIdentifier, maskMessageId, redactDigits, redactError } from './redact';

describe('maskIdentifier', () => {
  it('채널 접두어 · + 와 끝 4자리만 남긴다', () => {
    expect(maskIdentifier('whatsapp:+12025550142')).toBe('whatsapp:+*******0142');
    expect(maskIdentifier('+12025550142')).toBe('+*******0142');
    expect(maskIdentifier('17841400000000001')).toBe('*************0001');
  });

  it('4자리 이하는 전부 가린다', () => {
    expect(maskIdentifier('1234')).toBe('****');
    expect(maskIdentifier('whatsapp:+12')).toBe('whatsapp:+**');
  });

  it('빈 값 · null · undefined 는 -', () => {
    expect(maskIdentifier('')).toBe('-');
    expect(maskIdentifier(null)).toBe('-');
    expect(maskIdentifier(undefined)).toBe('-');
  });

  it('원래 번호가 결과에 남지 않는다', () => {
    expect(maskIdentifier('whatsapp:+12025550142')).not.toContain('2025550');
  });
});

describe('maskMessageId', () => {
  const WAMID = 'wamid.HQsxMjAyNTU1MDE0MhUCABEYEjNFQjBBMUIyQzNENEU1RjZBNwA=';
  const PHONE = '12025550142';

  it('wamid 는 끝 12자리만 남긴다', () => {
    expect(maskMessageId(WAMID)).toBe('wamid.…NEU1RjZBNwA=');
    expect(maskMessageId(WAMID.replace('wamid', 'WAMID'))).toBe('WAMID.…NEU1RjZBNwA=');
  });

  it('원래 id 에서는 번호가 디코드되고, 남긴 끝자리에서는 어디서 끊어 읽어도 나오지 않는다', () => {
    const decode = (value: string) => Buffer.from(value, 'base64').toString('latin1');
    expect(decode(WAMID.slice('wamid.'.length))).toContain(PHONE);

    const tail = maskMessageId(WAMID).split('…')[1];
    for (const offset of [0, 1, 2, 3]) {
      expect(decode(tail.slice(offset))).not.toContain(PHONE.slice(-4));
    }
  });

  it('번호가 들어 있지 않은 id 는 그대로 둔다', () => {
    for (const id of ['SM00000000000000000000000000000001', 'aWdfZAG1faXRlbToxOklHTWVzc2FnZAUlE', 'local-1765332000000']) {
      expect(maskMessageId(id)).toBe(id);
    }
    expect(maskMessageId(34)).toBe('34');
  });

  it('SID 없는 Twilio 요청에 만든 id 는 번호를 가린다', () => {
    expect(maskMessageId('wa-fallback-whatsapp:+12025550142-whatsapp:+12125550101')).toBe(
      'wa-fallback-whatsapp:+*******0142-whatsapp:+*******0101',
    );
  });

  it('12자리 경계 — 12자리까지는 그대로(번호가 들어갈 길이가 아니다), 13자리부터 줄인다', () => {
    expect(maskMessageId('wamid.ABCDEFGHIJKL')).toBe('wamid.ABCDEFGHIJKL');
    expect(maskMessageId('wamid.xABCDEFGHIJKL')).toBe('wamid.…ABCDEFGHIJKL');
    expect(maskMessageId('wamid.')).toBe('wamid.');
  });

  it('빈 값 · null · undefined 는 -', () => {
    expect(maskMessageId('')).toBe('-');
    expect(maskMessageId(null)).toBe('-');
    expect(maskMessageId(undefined)).toBe('-');
  });
});

describe('redactError', () => {
  const PHONE = '12025550142';

  it('Error 는 stack 째 남기되 번호를 가린다', () => {
    const text = redactError(new Error(`The 'To' number whatsapp:+${PHONE} is not a valid phone number`));
    expect(text).toContain("The 'To' number whatsapp:+*******0142 is not a valid phone number");
    expect(text).toContain('redact.spec.ts');
    expect(text).not.toContain(PHONE);
  });

  it('공급사 오류 객체는 내용을 펼치고 코드는 남긴다', () => {
    const text = redactError({ message: `Object with ID '17841400000004321' does not exist`, code: 100, error_subcode: 2534022 });
    expect(text).toContain("ID '*************4321' does not exist");
    expect(text).toContain('100');
    expect(text).toContain('2534022');
  });

  it('순환 참조 · Error 아닌 값에도 던지지 않는다', () => {
    const circular: Record<string, unknown> = { to: PHONE };
    circular.self = circular;
    expect(redactError(circular)).not.toContain(PHONE);
    expect(redactError('boom')).toBe('boom');
    expect(redactError(undefined)).toBe('undefined');
    expect(redactError(null)).toBe('null');
  });
});

describe('redactDigits', () => {
  it('8자리 이상 숫자열은 끝 4자리만 남긴다', () => {
    expect(redactDigits('write failed for whatsapp:+12025550142')).toBe('write failed for whatsapp:+*******0142');
    expect(redactDigits('ids 17841400000000001 and 2025550142')).toBe('ids *************0001 and ******0142');
  });

  it('7자리 이하 숫자(공급사 오류 코드 · 포트 · 시각)는 그대로 — 8자리부터 가린다', () => {
    expect(redactDigits('[131047] {"error_subcode":2534022}')).toBe('[131047] {"error_subcode":2534022}');
    expect(redactDigits('1234567 12345678')).toBe('1234567 ****5678');
    expect(redactDigits('code 63049 at 10:42, port 5432')).toBe('code 63049 at 10:42, port 5432');
  });

  it('빈 문자열 · 유니코드는 그대로, 300자에서 자른다', () => {
    expect(redactDigits('')).toBe('');
    expect(redactDigits('수신거부 반영 실패 🙏')).toBe('수신거부 반영 실패 🙏');
    const long = 'x'.repeat(400);
    expect(redactDigits(long)).toBe(`${'x'.repeat(300)}…`);
  });
});
