import { maskIdentifier } from './redact';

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
