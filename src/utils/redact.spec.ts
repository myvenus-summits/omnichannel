import { maskIdentifier, redactDigits } from './redact';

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

describe('redactDigits', () => {
  it('6자리 이상 숫자열은 끝 4자리만 남긴다', () => {
    expect(redactDigits('write failed for whatsapp:+12025550142')).toBe('write failed for whatsapp:+*******0142');
    expect(redactDigits('ids 17841400000000001 and 2025550142')).toBe('ids *************0001 and ******0142');
  });

  it('5자리 이하 숫자(오류 코드 · 포트 · 시각)는 그대로', () => {
    expect(redactDigits('code 63049 at 10:42, port 5432')).toBe('code 63049 at 10:42, port 5432');
  });

  it('빈 문자열 · 유니코드는 그대로, 300자에서 자른다', () => {
    expect(redactDigits('')).toBe('');
    expect(redactDigits('수신거부 반영 실패 🙏')).toBe('수신거부 반영 실패 🙏');
    const long = 'x'.repeat(400);
    expect(redactDigits(long)).toBe(`${'x'.repeat(300)}…`);
  });
});
