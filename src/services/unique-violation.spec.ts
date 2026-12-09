import { isUniqueViolation } from './unique-violation';

describe('isUniqueViolation', () => {
  it.each([
    ['code 23505', { code: '23505' }],
    ['driverError.code 23505', { driverError: { code: '23505' } }],
    ['TypeORM 처럼 둘 다', Object.assign(new Error('dup'), { code: '23505', driverError: { code: '23505' } })],
  ])('%s → true', (_label, error) => {
    expect(isUniqueViolation(error)).toBe(true);
  });

  it.each([
    ['null', null],
    ['undefined', undefined],
    ['문자열', '23505'],
    ['다른 SQLSTATE', { code: '57P01' }],
    ['숫자 23505', { code: 23505 }],
    ['driverError null', { driverError: null }],
    ['code 없는 Error', new Error('duplicate key')],
  ])('%s → false', (_label, error) => {
    expect(isUniqueViolation(error)).toBe(false);
  });
});
