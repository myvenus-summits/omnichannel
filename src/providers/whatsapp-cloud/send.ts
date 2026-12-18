/**
 * WhatsApp Cloud API 발송 몸통(`POST /{phone_number_id}/messages`) 만들기 — 순수 함수만 둔다.
 */

import { isBsuid } from './bsuid';

/** Graph 템플릿 구성 요소. 모양은 Meta 문서 그대로 넘긴다(header · body · button). */
export interface WhatsAppCloudTemplateComponent {
  type: string;
  sub_type?: string;
  index?: string | number;
  parameters: Array<Record<string, unknown>>;
}

/** Cloud API 템플릿은 ContentSid 하나가 아니라 이름 + 언어로 고른다. */
export interface WhatsAppCloudTemplate {
  name: string;
  language: string;
  /**
   * 생략하면 변수(`{ "1": .., "2": .. }`)를 번호 순서대로 본문 인자로 넣는다. 본문에 같은 변수가 두 번 나오거나
   * 버튼 · 헤더에 변수가 있는 템플릿은 이 기본값이 틀린다 — Twilio 에서 옮겨 온 템플릿은 Twilio 가 변수 번호를
   * 다시 매겨 MW 실측 67개 중 31개가 그랬다. 그런 템플릿은 `buildCloudTemplateFromTwilioContent` 결과를 쓴다.
   * 헤더 · 버튼 변수, quick-reply 버튼 payload 가 있는 템플릿은 여기에 직접 넣는다 — payload 를 싣지
   * 않으면 Meta 는 버튼 탭 웹훅의 payload 에 버튼 문구를 넣는다(버튼 id 로 분기하는 소비처가 깨진다).
   */
  components?: WhatsAppCloudTemplateComponent[];
  /**
   * Meta 템플릿 카테고리(`MARKETING` · `UTILITY` · `AUTHENTICATION`). 발송 몸통에는 싣지 않는다 — 어댑터가
   * 발송 경로를 고를 때만 본다(`whatsappCloud.marketingMessages`). resolver 가 Meta 목록에서 읽어 채운다.
   * @since 1.17.0
   */
  category?: string;
}

/** Meta 카테고리가 마케팅인가(대소문자 무시). 모르면 false — 마케팅 전용 경로로 보내지 않는다. */
export function isMarketingTemplate(template: Pick<WhatsAppCloudTemplate, 'category'>): boolean {
  return template.category?.trim().toUpperCase() === 'MARKETING';
}

/**
 * BSUID 수신자에게 보낼 수 없는 템플릿인가 — Meta 는 인증 템플릿(1탭 · 0탭 · 코드 복사)을 BSUID 로 받지
 * 않는다(131062). 카테고리를 모르면 false — 보내 보고 Meta 의 답을 그대로 돌려준다.
 */
export function isAuthenticationTemplate(template: Pick<WhatsAppCloudTemplate, 'category'>): boolean {
  return template.category?.trim().toUpperCase() === 'AUTHENTICATION';
}

const TEMPLATE_ID_PREFIX = 'cloud:';

/**
 * 템플릿을 문자열 하나로 넘겨야 하는 자리(`ChannelAdapter.sendTemplateMessage` · 메시지 메타데이터)를
 * 위한 표기. `cloud:<언어>:<이름>` — 이름은 소문자 · 숫자 · `_` 만 쓰고, 언어 코드는 `en_US` · `id`
 * 모양이라 `:` 와 겹치지 않는다.
 */
export function encodeCloudTemplateId(template: Pick<WhatsAppCloudTemplate, 'name' | 'language'>): string {
  return `${TEMPLATE_ID_PREFIX}${template.language}:${template.name}`;
}

export function parseCloudTemplateId(templateId: string): { name: string; language: string } | null {
  if (!templateId.startsWith(TEMPLATE_ID_PREFIX)) return null;
  const rest = templateId.slice(TEMPLATE_ID_PREFIX.length);
  const separator = rest.indexOf(':');
  if (separator <= 0 || separator === rest.length - 1) return null;
  return { language: rest.slice(0, separator), name: rest.slice(separator + 1) };
}

/**
 * 고객 식별자 → Cloud API 수신자. `whatsapp:+6281..` · `+6281..` · `6281..` → `6281..`, `whatsapp:<BSUID>` →
 * `<BSUID>`(그대로 — Meta 는 바뀐 값을 거절한다). 숫자가 없거나 BSUID 가 아닌 글자가 섞였으면 `null` —
 * 숫자만 골라 보내면 BSUID 의 숫자가 남의 번호가 된다(AXRND-507).
 */
export function toCloudRecipient(to: string): string | null {
  const rest = to.replace(/^whatsapp:/i, '').trim();
  if (isBsuid(rest)) return rest;
  if (/[A-Za-z]/.test(rest)) return null;
  const digits = rest.replace(/\D/g, '');
  return digits || null;
}

/**
 * 변수 → 본문 인자. **번호 순서**로 정렬한다 — 문자열 정렬이면 키가 10개를 넘을 때 `'10'` 이 `'2'`
 * 앞에 서서 고객이 값이 뒤섞인 문장을 받는다(summits-crm 원본의 함정).
 */
export function bodyComponentsFromVariables(
  variables: Readonly<Record<string, string>>,
): WhatsAppCloudTemplateComponent[] {
  const keys = Object.keys(variables);
  if (keys.length === 0) return [];
  const allNumeric = keys.every((key) => /^\d+$/.test(key));
  keys.sort(allNumeric ? (a, b) => Number(a) - Number(b) : undefined);
  return [
    {
      type: 'body',
      parameters: keys.map((key) => ({ type: 'text', text: variables[key] ?? '' })),
    },
  ];
}

/**
 * `biz_opaque_callback_data` 길이 상한 — Meta 메시지 참조 문서 · changelog(256 → 512). 넘기면 어댑터가 보내지
 * 않고 실패로 돌려준다(AXRND-506).
 */
export const BIZ_OPAQUE_CALLBACK_DATA_MAX_LENGTH = 512;

interface Envelope {
  /** 한 토큰이 같은 번호의 메시징 계정 여럿에 닿을 때 어느 계정으로 보낼지(병행 기간). 미검증 — P2 왕복에서 확인. */
  messagingAccountId?: string;
  /** 고객 메시지에 답장으로 붙일 때. Cloud API 메시지 id(`wamid.`)만 받는다. */
  replyToExternalId?: string;
  /**
   * 상태 웹훅(`statuses[].biz_opaque_callback_data`)에 그대로 돌아오는 값(AXRND-506). 빈 값이면 싣지 않는다.
   * 그 WABA 의 `messages` 를 구독한 앱은 모두 받는다 — 번호 · 이름 같은 개인정보를 싣지 않는다.
   */
  bizOpaqueCallbackData?: string;
}

/** `to` 는 `toCloudRecipient` 결과 — 번호(숫자) 또는 BSUID. BSUID 는 `to` 대신 `recipient` 로 싣는다. */
function envelope(to: string, extra: Envelope): Record<string, unknown> {
  const replyTo = extra.replyToExternalId;
  return {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    // 둘 다 실으면 Meta 는 `to` 를 쓴다 — 하나만 싣는다.
    ...(isBsuid(to) ? { recipient: to } : { to }),
    // Twilio 시절 메시지(SM…)에 답장하면 Meta 가 거절한다 — 그때는 답장 표시만 빼고 보낸다.
    ...(replyTo && replyTo.startsWith('wamid.') ? { context: { message_id: replyTo } } : {}),
    ...(extra.messagingAccountId ? { messaging_account_id: extra.messagingAccountId } : {}),
    ...(extra.bizOpaqueCallbackData ? { biz_opaque_callback_data: extra.bizOpaqueCallbackData } : {}),
  };
}

export function buildTextPayload(to: string, text: string, extra: Envelope = {}): Record<string, unknown> {
  return {
    ...envelope(to, extra),
    type: 'text',
    // Twilio 는 링크 미리보기를 자동으로 붙였다. Cloud API 는 켜야 붙는다.
    text: { body: text, preview_url: /https?:\/\//i.test(text) },
  };
}

export function buildMediaPayload(
  to: string,
  kind: 'image' | 'document',
  link: string,
  caption: string | undefined,
  extra: Envelope = {},
): Record<string, unknown> {
  const media: Record<string, unknown> = { link };
  if (caption) media.caption = caption;
  if (kind === 'document') {
    const fileName = fileNameOf(link);
    if (fileName) media.filename = fileName;
  }
  return { ...envelope(to, extra), type: kind, [kind]: media };
}

export function buildTemplatePayload(
  to: string,
  template: WhatsAppCloudTemplate,
  variables: Readonly<Record<string, string>>,
  extra: Envelope = {},
): Record<string, unknown> {
  const components = template.components ?? bodyComponentsFromVariables(variables);
  return {
    ...envelope(to, extra),
    type: 'template',
    template: {
      name: template.name,
      language: { code: template.language },
      ...(components.length > 0 ? { components } : {}),
    },
  };
}

function fileNameOf(link: string): string | null {
  try {
    const segment = new URL(link).pathname.split('/').pop();
    return segment ? decodeURIComponent(segment) : null;
  } catch {
    return null;
  }
}
