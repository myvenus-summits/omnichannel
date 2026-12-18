import { classifyWhatsAppError, shouldPauseBulkSend } from './whatsapp-error-codes';

describe('classifyWhatsAppError', () => {
  it.each([
    [63016, 'outside_window'],
    [131047, 'outside_window'],
    [63049, 'marketing_not_delivered'],
    [131049, 'marketing_not_delivered'],
    [63018, 'rate_limited'],
    [130429, 'rate_limited'],
    [131056, 'rate_limited'],
    [63024, 'invalid_recipient'],
    [131026, 'invalid_recipient'],
    [131062, 'invalid_recipient'],
    [132001, 'template_error'],
    [131050, 'user_opted_out'],
    [131042, 'payment_required'],
    [190, 'auth_failed'],
    [20003, 'auth_failed'],
    [131053, 'media_error'],
    [131000, 'provider_unavailable'],
  ])('%s → %s', (code, category) => {
    expect(classifyWhatsAppError(code)).toBe(category);
  });

  it('같은 뜻의 Twilio 코드와 Cloud API 코드는 같은 분류다', () => {
    expect(classifyWhatsAppError(63016)).toBe(classifyWhatsAppError(131047));
    expect(classifyWhatsAppError(63049)).toBe(classifyWhatsAppError(131049));
    expect(classifyWhatsAppError(63018)).toBe(classifyWhatsAppError(131056));
  });

  it('문자열 코드도 읽는다(Twilio 상태 콜백 ErrorCode · "[63018]" 표기)', () => {
    expect(classifyWhatsAppError('63018')).toBe('rate_limited');
    expect(classifyWhatsAppError('[131049]')).toBe('marketing_not_delivered');
  });

  it('모르는 코드 · 빈 값은 unknown', () => {
    expect(classifyWhatsAppError(999999)).toBe('unknown');
    expect(classifyWhatsAppError(null)).toBe('unknown');
    expect(classifyWhatsAppError(undefined)).toBe('unknown');
    expect(classifyWhatsAppError('')).toBe('unknown');
    expect(classifyWhatsAppError('abc')).toBe('unknown');
  });
});

describe('shouldPauseBulkSend', () => {
  it('계정 · 템플릿 단위 실패는 멈춘다', () => {
    expect(shouldPauseBulkSend('rate_limited')).toBe(true);
    expect(shouldPauseBulkSend('template_error')).toBe(true);
    expect(shouldPauseBulkSend('payment_required')).toBe(true);
    expect(shouldPauseBulkSend('auth_failed')).toBe(true);
  });

  it('고객 단위 실패는 멈추지 않는다', () => {
    expect(shouldPauseBulkSend('marketing_not_delivered')).toBe(false);
    expect(shouldPauseBulkSend('invalid_recipient')).toBe(false);
    expect(shouldPauseBulkSend('user_opted_out')).toBe(false);
    expect(shouldPauseBulkSend('unknown')).toBe(false);
  });
});
