const contentAndApprovalsList = jest.fn();
const contentsList = jest.fn();
const contentFetch = jest.fn();

jest.mock('twilio', () =>
  jest.fn(() => ({
    content: {
      v1: { contents: { get: () => ({ fetch: contentFetch }) } },
      v2: {
        contents: { list: contentsList },
        contentAndApprovals: { list: contentAndApprovalsList },
      },
    },
  })),
);

import { TwilioContentClient } from './twilio-content.client';

const config = { accountSid: 'AC00000000000000000000000000000000', authToken: 'token' };

describe('TwilioContentClient — 이름 없는 콘텐츠 (MW-182 를 MV 경로에도)', () => {
  beforeEach(() => jest.clearAllMocks());

  it('listAll 검색은 friendlyName 이 null 인 콘텐츠가 섞여도 터지지 않고 본문으로 찾는다', async () => {
    contentAndApprovalsList.mockResolvedValue([
      { sid: 'HX1', friendlyName: null, language: 'en', types: { 'twilio/text': { body: 'Visit us' } } },
      { sid: 'HX2', friendlyName: 'promo', language: 'en', types: { 'twilio/text': { body: 'Sale' } } },
    ]);
    const found = await new TwilioContentClient().listAll(config, 'visit');
    expect(found.map((t) => [t.sid, t.name])).toEqual([['HX1', '']]);
  });

  it('listApproved 검색도 같다', async () => {
    contentsList.mockResolvedValue([
      { sid: 'HX1', friendlyName: undefined, language: 'en', types: { 'twilio/text': { body: 'Hi' } } },
    ]);
    const found = await new TwilioContentClient().listApproved(config, 'promo');
    expect(found).toEqual([]);
  });

  it('getOne 의 이름도 문자열로 좁힌다', async () => {
    contentFetch.mockResolvedValue({ sid: 'HX1', friendlyName: 42, language: 'en', types: {} });
    await expect(new TwilioContentClient().getOne('HX1', config)).resolves.toMatchObject({ name: '' });
  });

  it('이름이 있으면 그대로 (기존 동작)', async () => {
    contentAndApprovalsList.mockResolvedValue([{ sid: 'HX2', friendlyName: 'promo', types: {} }]);
    const [item] = await new TwilioContentClient().listAll(config);
    expect(item.name).toBe('promo');
  });
});

describe('TwilioContentClient — 전체 목록의 쪽 크기 (MV-1028)', () => {
  beforeEach(() => jest.clearAllMocks());

  it('listAll 은 쪽 크기 500 으로 받는다 — 주지 않으면 50개씩 나뉘고 쪽 경계에서 행이 빠진다', async () => {
    contentAndApprovalsList.mockResolvedValue([]);
    await expect(new TwilioContentClient().listAll(config)).resolves.toEqual([]);
    expect(contentAndApprovalsList).toHaveBeenCalledWith({ pageSize: 500 });
  });

  it('조회가 실패하면 빈 목록으로 삼키지 않고 그대로 올린다', async () => {
    contentAndApprovalsList.mockRejectedValue(new Error('Twilio 503'));
    await expect(new TwilioContentClient().listAll(config)).rejects.toThrow('Twilio 503');
  });
});
