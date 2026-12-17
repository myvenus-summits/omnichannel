import { cloudDefinitionFromTwilioTypes, cloudDraftFromTwilioTypes } from './template-content';
import { buildCloudTemplateFromTwilioContent } from './template-mapping';

// MD(AXRND-190) 스펙을 옮겼다. 주소 · 값은 지어낸 것이다.
describe('template-content', () => {
  const mediaTypes = {
    'twilio/media': {
      body: 'Hi {{2}}, promo {{1}} for {{2}}!',
      media: ['https://static.example.com/templates/image/{{3}}'],
    },
  };

  describe('cloudDraftFromTwilioTypes', () => {
    it('정상: 본문 변수를 나온 순서대로 다시 매기고 예시를 그 자리 값으로 채운다', () => {
      const result = cloudDraftFromTwilioTypes(
        { 'twilio/text': { body: 'Halo {{2}}, booking {{1}}. Sampai {{2}}' } },
        { '1': 'Senin', '2': 'Budi' },
      );
      expect(result).toEqual({
        ok: true,
        draft: {
          body: 'Halo {{1}}, booking {{2}}. Sampai {{3}}',
          examples: { '1': 'Budi', '2': 'Senin', '3': 'Budi' },
        },
      });
    });

    it('정상: 이미지 헤더의 변수 자리는 샘플 파일명으로 https 주소를 만든다', () => {
      const result = cloudDraftFromTwilioTypes(mediaTypes, {
        '1': 'sample_1',
        '2': 'sample_2',
        '3': 'promo-dec.jpg',
      });
      expect(result).toEqual({
        ok: true,
        draft: {
          body: 'Hi {{1}}, promo {{2}} for {{3}}!',
          examples: { '1': 'sample_2', '2': 'sample_1', '3': 'sample_2' },
          headerImageUrl: 'https://static.example.com/templates/image/promo-dec.jpg',
        },
      });
    });

    it('정상: 이미지 주소가 상수면 그대로 쓴다(MV 는 이미지를 콘텐츠에 고정한다 — MV-710)', () => {
      const result = cloudDraftFromTwilioTypes(
        {
          'twilio/media': {
            body: 'Promo {{1}}',
            media: ['https://cdn.example.com/wa-templates/fixed.png'],
          },
        },
        { '1': 'Desember' },
      );
      expect(result).toEqual({
        ok: true,
        draft: {
          body: 'Promo {{1}}',
          examples: { '1': 'Desember' },
          headerImageUrl: 'https://cdn.example.com/wa-templates/fixed.png',
        },
      });
    });

    it('실패: 빠른 답장 · 카드 · 종류 둘 · 종류 없음은 사유와 함께 거절', () => {
      for (const types of [
        { 'twilio/quick-reply': { body: 'x', actions: [] } },
        { 'whatsapp/card': { body: 'x' } },
        {
          'twilio/text': { body: 'x' },
          'twilio/media': { body: 'x', media: ['https://a/b.png'] },
        },
        {},
        null,
      ]) {
        const result = cloudDraftFromTwilioTypes(types as never, {});
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.reason).toContain('본문 · 이미지 헤더');
      }
    });

    it('실패: 본문 공백 · 이미지 주소 0 · 2개 · 샘플 파일명 없음 · https 아님', () => {
      expect(cloudDraftFromTwilioTypes({ 'twilio/text': { body: '  ' } }, {})).toEqual({
        ok: false,
        reason: '템플릿 본문이 비어 있습니다',
      });
      expect(cloudDraftFromTwilioTypes({ 'twilio/media': { body: 'x', media: [] } }, {}).ok).toBe(
        false,
      );
      expect(
        cloudDraftFromTwilioTypes(
          { 'twilio/media': { body: 'x', media: ['https://a/1.png', 'https://a/2.png'] } },
          {},
        ).ok,
      ).toBe(false);
      expect(cloudDraftFromTwilioTypes(mediaTypes, { '1': 'a', '2': 'b' })).toEqual({
        ok: false,
        reason: expect.stringContaining('샘플 파일명'),
      });
      expect(
        cloudDraftFromTwilioTypes(
          { 'twilio/media': { body: 'x', media: ['http://static.example.com/{{1}}'] } },
          { '1': 'a.png' },
        ),
      ).toEqual({ ok: false, reason: expect.stringContaining('https') });
    });

    it('경계: 변수 없는 본문 · 예시가 비면 sample_<원래 번호> · 치환 토큰은 변수가 아니다', () => {
      expect(cloudDraftFromTwilioTypes({ 'twilio/text': { body: 'Terima kasih' } }, null)).toEqual({
        ok: true,
        draft: { body: 'Terima kasih', examples: {} },
      });
      expect(
        cloudDraftFromTwilioTypes(
          { 'twilio/text': { body: 'Hi {{ 4 }} — {{clinicGoogleMapsUrl}}' } },
          { '4': '   ' },
        ),
      ).toEqual({
        ok: true,
        draft: { body: 'Hi {{1}} — {{clinicGoogleMapsUrl}}', examples: { '1': 'sample_4' } },
      });
    });
  });

  describe('cloudDefinitionFromTwilioTypes + buildCloudTemplateFromTwilioContent', () => {
    it('정상: 만든 모양으로 보낼 인자를 다시 만든다 — 이미지 헤더 링크 · 본문은 나온 순서 · 분류', () => {
      const definition = cloudDefinitionFromTwilioTypes(mediaTypes, 'promo_x1', 'id', 'MARKETING');
      expect(definition).toEqual({
        name: 'promo_x1',
        language: 'id',
        category: 'MARKETING',
        parameter_format: 'POSITIONAL',
        components: [
          { type: 'HEADER', format: 'IMAGE' },
          { type: 'BODY', text: 'Hi {{1}}, promo {{2}} for {{3}}!' },
        ],
      });
      const built = buildCloudTemplateFromTwilioContent({ types: mediaTypes }, definition!, {
        '1': '20%',
        '2': 'Budi',
        '3': 'dec.jpg',
      });
      expect(built).toEqual({
        ok: true,
        template: {
          name: 'promo_x1',
          language: 'id',
          category: 'MARKETING',
          components: [
            {
              type: 'header',
              parameters: [
                {
                  type: 'image',
                  image: { link: 'https://static.example.com/templates/image/dec.jpg' },
                },
              ],
            },
            {
              type: 'body',
              parameters: [
                { type: 'text', text: 'Budi' },
                { type: 'text', text: '20%' },
                { type: 'text', text: 'Budi' },
              ],
            },
          ],
        },
      });
    });

    it('정상: 상수 이미지 주소는 그 주소를 헤더 링크로 싣는다', () => {
      const types = {
        'twilio/media': { body: 'Promo {{1}}', media: ['https://cdn.example.com/fixed.png'] },
      };
      const definition = cloudDefinitionFromTwilioTypes(types, 'promo_x2', 'en');
      const built = buildCloudTemplateFromTwilioContent({ types }, definition!, { '1': 'Dec' });
      expect(built).toEqual({
        ok: true,
        template: {
          name: 'promo_x2',
          language: 'en',
          components: [
            {
              type: 'header',
              parameters: [{ type: 'image', image: { link: 'https://cdn.example.com/fixed.png' } }],
            },
            { type: 'body', parameters: [{ type: 'text', text: 'Dec' }] },
          ],
        },
      });
    });

    it('실패: 지원하지 않는 종류는 정의가 없다(null)', () => {
      expect(
        cloudDefinitionFromTwilioTypes({ 'twilio/quick-reply': { body: 'x' } }, 'n', 'id'),
      ).toBeNull();
      expect(cloudDefinitionFromTwilioTypes(null, 'n', 'id')).toBeNull();
    });

    it('경계: 분류가 없으면 싣지 않는다 · 변수 없는 본문은 본문 인자도 없다', () => {
      const types = { 'twilio/text': { body: 'Terima kasih' } };
      const definition = cloudDefinitionFromTwilioTypes(types, 'thanks_x1', 'id');
      expect(definition).not.toHaveProperty('category');
      expect(buildCloudTemplateFromTwilioContent({ types }, definition!, {})).toEqual({
        ok: true,
        template: { name: 'thanks_x1', language: 'id', components: [] },
      });
    });
  });
});
