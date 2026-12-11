import { parseWhatsAppCloudWebhook } from './webhook-parser';
import type {
  TemplateCategoryHookEvent,
  TemplateQualityHookEvent,
  TemplateStatusHookEvent,
} from './template-events';

/**
 * AXRND-188 3차 ②: 템플릿 웹훅 3종. 아래 `DOC_*` payload 는 Meta 웹훅 참조 문서(12-11)의 예시를 그대로
 * 옮겼다 — 모양을 바꾸지 않는다(실수신 payload 는 아직 없다).
 */
const DOC_APPROVED = {
  entry: [
    {
      id: '102290129340398',
      time: 1751247548,
      changes: [
        {
          value: {
            event: 'APPROVED',
            message_template_id: 1689556908129832,
            message_template_name: 'order_confirmation',
            message_template_language: 'en-US',
            reason: 'NONE',
            message_template_category: 'UTILITY',
          },
          field: 'message_template_status_update',
        },
      ],
    },
  ],
  object: 'whatsapp_business_account',
};

const DOC_REJECTED = {
  entry: [
    {
      id: '102290129340398',
      time: 1751247548,
      changes: [
        {
          value: {
            event: 'REJECTED',
            message_template_id: 1689556908129835,
            message_template_name: 'abandoned_cart',
            message_template_language: 'en',
            reason: 'INVALID_FORMAT',
            message_template_category: 'MARKETING',
            rejection_info: {
              reason:
                'Your template has parameters placed next to each other (like {{1}}{{2}}) without text or punctuation between them.',
              recommendation:
                'Separate parameters with descriptive text and ensure each parameter is clearly contextualized.',
            },
          },
          field: 'message_template_status_update',
        },
      ],
    },
  ],
  object: 'whatsapp_business_account',
};

const DOC_CATEGORY_IMPENDING = {
  entry: [
    {
      id: '102290129340398',
      time: 1746082800,
      changes: [
        {
          field: 'template_category_update',
          value: {
            message_template_id: 278077987957091,
            message_template_name: 'welcome_template',
            message_template_language: 'en-US',
            new_category: 'UTILITY',
            correct_category: 'MARKETING',
            category_update_timestamp: 1746169200,
          },
        },
      ],
    },
  ],
  object: 'whatsapp_business_account',
};

const DOC_CATEGORY_CHANGED = {
  entry: [
    {
      id: '102290129340398',
      time: 1746169200,
      changes: [
        {
          field: 'template_category_update',
          value: {
            message_template_id: 278077987957091,
            message_template_name: 'welcome_template',
            message_template_language: 'en-US',
            previous_category: 'UTILITY',
            new_category: 'MARKETING',
          },
        },
      ],
    },
  ],
  object: 'whatsapp_business_account',
};

const DOC_QUALITY = {
  entry: [
    {
      id: '102290129340398',
      time: 1674864290,
      changes: [
        {
          value: {
            previous_quality_score: 'GREEN',
            new_quality_score: 'YELLOW',
            message_template_id: 806312974732579,
            message_template_name: 'welcome_template',
            message_template_language: 'en-US',
          },
          field: 'message_template_quality_update',
        },
      ],
    },
  ],
  object: 'whatsapp_business_account',
};

/** 문서 예시의 value 를 덮어 쓴 상태 웹훅. */
function statusPayload(value: Record<string, unknown>, entry: Record<string, unknown> = {}) {
  return {
    object: 'whatsapp_business_account',
    entry: [
      {
        id: '102290129340398',
        time: 1751247548,
        ...entry,
        changes: [
          {
            field: 'message_template_status_update',
            value: {
              event: 'APPROVED',
              message_template_id: 1689556908129832,
              message_template_name: 'order_confirmation',
              message_template_language: 'en-US',
              reason: 'NONE',
              message_template_category: 'UTILITY',
              ...value,
            },
          },
        ],
      },
    ],
  };
}

const onlyStatus = (payload: unknown): TemplateStatusHookEvent => {
  const { templateEvents, events, skipped } = parseWhatsAppCloudWebhook(payload);
  expect(events).toEqual([]);
  expect(skipped).toEqual([]);
  expect(templateEvents).toHaveLength(1);
  return templateEvents[0].event as TemplateStatusHookEvent;
};

describe('템플릿 웹훅 파싱 — 문서 예시 그대로', () => {
  it('상태 APPROVED: 메시징 계정 · id(문자열) · 이름 · 언어 · 시각 · 패키지 어휘 상태, 사유 NONE 은 null', () => {
    expect(onlyStatus(DOC_APPROVED)).toEqual({
      provider: 'meta_cloud',
      type: 'status',
      messagingAccountId: '102290129340398',
      templateId: '1689556908129832',
      templateName: 'order_confirmation',
      language: 'en-US',
      occurredAt: new Date(1751247548 * 1000),
      status: 'approved',
      providerStatus: 'APPROVED',
      reason: null,
      category: 'UTILITY',
      rejection: null,
      disabledAt: null,
      otherInfo: null,
    });
  });

  it('상태 REJECTED(형식 오류): 사유와 rejection_info 의 설명 · 권고를 싣는다', () => {
    const event = onlyStatus(DOC_REJECTED);
    expect(event.status).toBe('rejected');
    expect(event.reason).toBe('INVALID_FORMAT');
    expect(event.category).toBe('MARKETING');
    expect(event.rejection?.reason).toContain('{{1}}{{2}}');
    expect(event.rejection?.recommendation).toContain('Separate parameters');
  });

  it('카테고리 예고: 지금 값(new_category)과 바뀔 값(correct_category)을 이름이 헷갈리지 않게 푼다', () => {
    const { templateEvents } = parseWhatsAppCloudWebhook(DOC_CATEGORY_IMPENDING);
    expect(templateEvents.map((t) => t.event)).toEqual<TemplateCategoryHookEvent[]>([
      {
        provider: 'meta_cloud',
        type: 'category',
        phase: 'impending',
        messagingAccountId: '102290129340398',
        templateId: '278077987957091',
        templateName: 'welcome_template',
        language: 'en-US',
        occurredAt: new Date(1746082800 * 1000),
        category: 'UTILITY',
        previousCategory: null,
        upcomingCategory: 'MARKETING',
        upcomingAt: new Date(1746169200 * 1000),
      },
    ]);
  });

  it('카테고리 확정: 이전 → 바뀐 값', () => {
    const event = parseWhatsAppCloudWebhook(DOC_CATEGORY_CHANGED).templateEvents[0].event as TemplateCategoryHookEvent;
    expect(event.phase).toBe('changed');
    expect(event.previousCategory).toBe('UTILITY');
    expect(event.category).toBe('MARKETING');
    expect(event.upcomingCategory).toBeNull();
    expect(event.upcomingAt).toBeNull();
  });

  it('품질: 이전 · 새 점수', () => {
    const event = parseWhatsAppCloudWebhook(DOC_QUALITY).templateEvents[0].event as TemplateQualityHookEvent;
    expect(event).toMatchObject({
      type: 'quality',
      quality: 'YELLOW',
      previousQuality: 'GREEN',
      templateId: '806312974732579',
      occurredAt: new Date(1674864290 * 1000),
    });
  });
});

describe('템플릿 웹훅 파싱 — 상태 어휘', () => {
  it.each([
    ['PENDING', 'pending'],
    ['IN_APPEAL', 'pending'],
    ['PAUSED', 'paused'],
    ['DISABLED', 'disabled'],
    ['PENDING_DELETION', 'deleted'],
    ['DELETED', 'deleted'],
  ])('%s → %s (목록 API 와 같은 표)', (raw, expected) => {
    expect(onlyStatus(statusPayload({ event: raw })).status).toBe(expected);
  });

  it.each(['FLAGGED', 'REINSTATED', 'LOCKED', 'LIMIT_EXCEEDED', 'ARCHIVED', 'UNARCHIVED', 'SOMETHING_NEW'])(
    '상태가 아닌 사건 · 모르는 값 %s 는 unknown — 원래 값은 providerStatus 에',
    (raw) => {
      const event = onlyStatus(statusPayload({ event: raw }));
      expect(event.status).toBe('unknown');
      expect(event.providerStatus).toBe(raw);
    },
  );

  it('비활성 시각 · 정지 안내(other_info)를 싣는다', () => {
    const event = onlyStatus(
      statusPayload({
        event: 'DISABLED',
        disable_info: { disable_date: 1751300000 },
        other_info: { title: 'SECOND_PAUSE', description: 'paused twice' },
      }),
    );
    expect(event.disabledAt).toEqual(new Date(1751300000 * 1000));
    expect(event.otherInfo).toEqual({ title: 'SECOND_PAUSE', description: 'paused twice' });
  });

  it('삭제 예정이면 사유가 null 로 온다(문서) — null 그대로', () => {
    expect(onlyStatus(statusPayload({ event: 'PENDING_DELETION', reason: null })).reason).toBeNull();
  });
});

describe('템플릿 웹훅 파싱 — 경계 · 이상 입력', () => {
  it('템플릿 id 가 안전 정수 범위를 넘으면 null — 자릿수가 깨진 id 로 다른 템플릿을 가리키지 않는다', () => {
    const event = onlyStatus(statusPayload({ message_template_id: 2 ** 53 + 2 }));
    expect(event.templateId).toBeNull();
    expect(event.templateName).toBe('order_confirmation');
  });

  it('id 가 숫자 문자열로 오면 그대로, 숫자가 아닌 문자열이면 null', () => {
    expect(onlyStatus(statusPayload({ message_template_id: '1689556908129832' })).templateId).toBe('1689556908129832');
    expect(onlyStatus(statusPayload({ message_template_id: 'abc' })).templateId).toBeNull();
    expect(onlyStatus(statusPayload({ message_template_id: undefined })).templateId).toBeNull();
  });

  it('언어 · 시각이 없으면 빈 문자열 · null', () => {
    const event = onlyStatus(statusPayload({ message_template_language: undefined }, { time: undefined }));
    expect(event.language).toBe('');
    expect(event.occurredAt).toBeNull();
  });

  it('유니코드 이름은 그대로', () => {
    expect(onlyStatus(statusPayload({ message_template_name: '예약_안내_ü' })).templateName).toBe('예약_안내_ü');
  });

  it.each<[string, unknown, string]>([
    ['메시징 계정 id 가 없다', statusPayload({}, { id: undefined }), '메시징 계정 id(entry.id) 없음'],
    ['템플릿 이름이 없다', statusPayload({ message_template_name: '' }), '템플릿 이름 없음'],
    ['상태 값이 없다', statusPayload({ event: undefined }), '상태(event) 없음'],
  ])('%s → 건너뛰고 사유를 남긴다', (_name, payload, reason) => {
    const { templateEvents, skipped } = parseWhatsAppCloudWebhook(payload);
    expect(templateEvents).toEqual([]);
    expect(skipped).toEqual([{ reason, field: 'message_template_status_update' }]);
  });

  it('카테고리 · 품질에 새 값이 없으면 건너뛴다', () => {
    const noCategory = JSON.parse(JSON.stringify(DOC_CATEGORY_CHANGED));
    delete noCategory.entry[0].changes[0].value.new_category;
    const noQuality = JSON.parse(JSON.stringify(DOC_QUALITY));
    noQuality.entry[0].changes[0].value.new_quality_score = '';
    expect(parseWhatsAppCloudWebhook(noCategory).skipped).toEqual([
      { reason: '카테고리(new_category) 없음', field: 'template_category_update' },
    ]);
    expect(parseWhatsAppCloudWebhook(noQuality).skipped).toEqual([
      { reason: '품질 점수(new_quality_score) 없음', field: 'message_template_quality_update' },
    ]);
  });

  it('value 가 객체가 아니면 건너뛴다', () => {
    const payload = statusPayload({});
    (payload.entry[0].changes[0] as { value: unknown }).value = null;
    expect(parseWhatsAppCloudWebhook(payload).skipped).toEqual([
      { reason: 'value 가 객체가 아님', field: 'message_template_status_update' },
    ]);
  });

  it('한 요청의 여러 entry · change 를 순서대로 모두 돌려주고, 메시지와 섞여 와도 나눈다', () => {
    const payload = {
      object: 'whatsapp_business_account',
      entry: [
        DOC_APPROVED.entry[0],
        {
          id: '999000111222333',
          changes: [
            DOC_QUALITY.entry[0].changes[0],
            {
              field: 'messages',
              value: {
                messaging_product: 'whatsapp',
                metadata: { display_phone_number: '12125550100', phone_number_id: '106540352242922' },
                messages: [{ from: '12025550142', id: 'wamid.IN1', timestamp: '1765332000', type: 'text', text: { body: 'hi' } }],
              },
            },
          ],
        },
      ],
    };
    const { events, templateEvents, skipped } = parseWhatsAppCloudWebhook(payload);
    expect(skipped).toEqual([]);
    expect(events).toHaveLength(1);
    expect(templateEvents.map(({ event: e }) => [e.type, e.messagingAccountId])).toEqual([
      ['status', '102290129340398'],
      ['quality', '999000111222333'],
    ]);
  });
});
