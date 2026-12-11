import type { WhatsAppCloudTemplate, WhatsAppCloudTemplateComponent } from './send';

/**
 * Twilio Content(ContentSid) → Cloud API 템플릿 대응. 외부 호출 없이 값만 다룬다.
 *
 * 12-10 실측(MW 최상위 Twilio 계정 67개 · 그 WABA · `migrate_message_templates` 복사본 67개, 읽기 전용):
 * - Twilio 는 Meta 에 템플릿을 **`<심사 이름>_<ContentSid 소문자>`** 로 등록한다(67/67). 심사 이름만으로는
 *   찾을 수 없고(0/67), 같은 심사 이름 + 언어가 28쌍이라 이름만으로는 고르지도 못한다.
 * - 복사본은 이름 · 언어가 원본과 같고 id 만 새로 붙는다(67/67).
 * - Twilio 는 변수 번호를 **다시 매긴다**: Meta 본문 인자는 Twilio 본문에 변수가 **나온 순서** 1..n 이다(67/67 —
 *   같은 `{{1}}` 이 두 번 나오면 두 번째가 `{{9}}` 가 된다). URL 버튼의 변수는 Meta 버튼 인자 `{{1}}` 이 된다(31/31).
 *   그래서 변수를 번호순으로 본문에 넣는 기본 동작(`bodyComponentsFromVariables`)은 36/67 에서만 맞다.
 * Meta · Twilio 문서는 이 규칙을 적지 않는다(Twilio 는 인증 템플릿에만 `name_of_template_content_sid` 를 적는다).
 * 미디어 · 카드 · 빠른 답장 템플릿과 MD · MV 계정은 Meta 쪽을 읽을 토큰이 없어 미측정이다 → 만든 인자를 Meta 템플릿
 * 구조와 대조하고, 하나라도 어긋나면 만들지 않는다(보내지 않는 쪽이 틀린 문장을 보내는 쪽보다 낫다).
 */

/** Twilio Content API(`/v2/ContentAndApprovals`) 한 줄 중 대응에 쓰는 부분. */
export interface TwilioContentDefinition {
  sid: string;
  language: string;
  /** WhatsApp 심사 요청의 `name`. 심사를 넣지 않았으면 null. */
  approvalName: string | null;
  /** `twilio/text` · `twilio/media` · `twilio/call-to-action` · `twilio/quick-reply` · `twilio/card` · `whatsapp/card` … */
  types: Record<string, unknown>;
}

/** Graph `GET /{메시징 계정}/message_templates` 한 줄 중 대응에 쓰는 부분. */
export interface CloudTemplateDefinition {
  id?: string;
  name: string;
  language: string;
  status?: string;
  /** `MARKETING` · `UTILITY` · `AUTHENTICATION`. 목록 조회가 `category` 를 읽는다. */
  category?: string;
  parameter_format?: string;
  components?: CloudTemplateDefinitionComponent[];
}

export interface CloudTemplateDefinitionComponent {
  type: string;
  format?: string;
  text?: string;
  buttons?: Array<{ type: string; text?: string; url?: string }>;
}

export type CloudTemplateMatch =
  | { template: CloudTemplateDefinition; matchedBy: 'sid_suffix' | 'approval_name' }
  | { template: null; reason: 'not_found' | 'ambiguous_approval_name' };

export type CloudTemplateBuildResult =
  | { ok: true; template: WhatsAppCloudTemplate }
  | { ok: false; reason: string };

const TOKEN = /\{\{\s*(\d+)\s*\}\}/g;
const MEDIA_HEADER_FORMATS = new Set(['IMAGE', 'VIDEO', 'DOCUMENT']);

/** `{{n}}` 를 나온 순서대로. 같은 번호가 두 번 나오면 두 번 센다. */
export function variableOccurrences(text: string | undefined | null): string[] {
  if (!text) return [];
  return Array.from(text.matchAll(TOKEN), (match) => match[1]);
}

/** Twilio 가 Meta 에 등록하는 이름의 꼬리. ContentSid 는 계정 안에서 하나뿐이라 이 꼬리로 하나만 걸린다. */
function sidSuffix(sid: string): string {
  return `_${sid.toLowerCase()}`;
}

/**
 * ContentSid 에 해당하는 Cloud 템플릿을 고른다.
 * 1. 이름이 `_<ContentSid 소문자>` 로 끝나는 것(실측 규칙). ContentSid 는 계정 안에서 하나뿐이라 꼬리만으로 정해진다.
 *    둘 이상 걸리면(이론상) `<심사 이름>_<sid>` 와 정확히 같은 것 → 언어가 같은 것 순으로 좁힌다.
 * 2. 없으면 심사 이름 + 언어가 정확히 같은 것 — 하나일 때만(같은 이름이 여럿이면 고르지 않는다).
 */
export function findCloudTemplateForContent(
  content: Pick<TwilioContentDefinition, 'sid' | 'language' | 'approvalName'>,
  templates: readonly CloudTemplateDefinition[],
): CloudTemplateMatch {
  const suffix = sidSuffix(content.sid);
  const bySuffix = templates.filter((template) => template.name.endsWith(suffix));
  if (bySuffix.length === 1) return { template: bySuffix[0], matchedBy: 'sid_suffix' };
  if (bySuffix.length > 1) {
    const exactName = content.approvalName ? `${content.approvalName}${suffix}` : null;
    for (const narrowed of [
      bySuffix.filter((template) => template.name === exactName && template.language === content.language),
      bySuffix.filter((template) => template.name === exactName),
      bySuffix.filter((template) => template.language === content.language),
    ]) {
      if (narrowed.length === 1) return { template: narrowed[0], matchedBy: 'sid_suffix' };
    }
    return { template: null, reason: 'ambiguous_approval_name' };
  }

  if (!content.approvalName) return { template: null, reason: 'not_found' };
  const byName = templates.filter(
    (template) => template.name === content.approvalName && template.language === content.language,
  );
  if (byName.length === 1) return { template: byName[0], matchedBy: 'approval_name' };
  return {
    template: null,
    reason: byName.length > 1 ? 'ambiguous_approval_name' : 'not_found',
  };
}

interface TwilioAction {
  type?: string;
  id?: string;
  url?: string;
  code?: string;
}

interface TwilioTypeBody {
  body?: string;
  title?: string;
  header_text?: string;
  media?: string[];
  actions?: TwilioAction[];
}

/** 대응을 아는 Twilio 종류. 본문을 어느 칸에서 읽는지만 다르다(`twilio/card` 는 title 이 WhatsApp 본문이 된다). */
const BODY_FIELD: Record<string, 'body' | 'title'> = {
  'twilio/text': 'body',
  'twilio/media': 'body',
  'twilio/call-to-action': 'body',
  'twilio/quick-reply': 'body',
  'whatsapp/card': 'body',
  'twilio/card': 'title',
};

function pickTwilioType(types: Record<string, unknown>): { key: string; value: TwilioTypeBody } | null {
  const keys = Object.keys(types ?? {}).filter((key) => key in BODY_FIELD);
  if (keys.length !== 1) return null;
  const value = types[keys[0]];
  if (!value || typeof value !== 'object') return null;
  return { key: keys[0], value: value as TwilioTypeBody };
}

function substitute(text: string, variables: Readonly<Record<string, string>>): string | null {
  let missing = false;
  const result = text.replace(TOKEN, (_whole, key: string) => {
    const value = variables[key];
    if (value === undefined || value === null) {
      missing = true;
      return '';
    }
    return value;
  });
  return missing ? null : result;
}

/**
 * Twilio Content + 발송 변수 → Cloud API 템플릿(이름 · 언어 · 구성 요소).
 *
 * 인자 모양은 Meta 템플릿(`components`)이 정하고, 값은 Twilio 정의에서 변수가 나온 자리로 찾는다.
 * 만들 수 없으면(종류 미지원 · 변수 누락 · Meta 구조와 개수가 다름) `ok: false` 와 사유 — 이 경우 보내지 않는다.
 */
export function buildCloudTemplateFromTwilioContent(
  content: Pick<TwilioContentDefinition, 'types'>,
  template: CloudTemplateDefinition,
  variables: Readonly<Record<string, string>>,
): CloudTemplateBuildResult {
  if (template.parameter_format && template.parameter_format.toUpperCase() !== 'POSITIONAL') {
    return { ok: false, reason: `parameter_format=${template.parameter_format} 는 대응하지 않는다` };
  }
  const picked = pickTwilioType(content.types);
  if (!picked) {
    return {
      ok: false,
      reason: `대응하지 않는 Twilio 종류(${Object.keys(content.types ?? {}).join(',') || '없음'})`,
    };
  }
  const twilio = picked.value;
  const metaComponents = template.components ?? [];
  const components: WhatsAppCloudTemplateComponent[] = [];

  for (const meta of metaComponents) {
    const type = meta.type.toUpperCase();

    if (type === 'HEADER') {
      const format = (meta.format ?? '').toUpperCase();
      if (MEDIA_HEADER_FORMATS.has(format)) {
        const source = twilio.media?.[0];
        if (!source) return { ok: false, reason: `Meta 헤더가 ${format} 인데 Twilio 미디어가 없다` };
        const link = substitute(source, variables);
        if (link === null) return { ok: false, reason: '헤더 미디어 URL 의 변수가 비었다' };
        const kind = format.toLowerCase();
        components.push({ type: 'header', parameters: [{ type: kind, [kind]: { link } }] });
      } else if (format === 'TEXT') {
        const metaCount = variableOccurrences(meta.text).length;
        if (metaCount === 0) continue;
        const keys = variableOccurrences(twilio.header_text);
        if (keys.length !== metaCount) {
          return { ok: false, reason: `헤더 인자 수가 다르다(Meta ${metaCount} · Twilio ${keys.length})` };
        }
        const parameters = keys.map((key) => variables[key]);
        if (parameters.some((value) => value === undefined || value === null)) {
          return { ok: false, reason: '헤더 변수가 비었다' };
        }
        components.push({
          type: 'header',
          parameters: parameters.map((text) => ({ type: 'text', text })),
        });
      }
      continue;
    }

    if (type === 'BODY') {
      const metaCount = variableOccurrences(meta.text).length;
      const keys = variableOccurrences(twilio[BODY_FIELD[picked.key]]);
      if (keys.length !== metaCount) {
        return { ok: false, reason: `본문 인자 수가 다르다(Meta ${metaCount} · Twilio ${keys.length})` };
      }
      if (metaCount === 0) continue;
      const missing = keys.find((key) => variables[key] === undefined || variables[key] === null);
      if (missing !== undefined) return { ok: false, reason: `본문 변수 {{${missing}}} 가 비었다` };
      components.push({
        type: 'body',
        parameters: keys.map((key) => ({ type: 'text', text: variables[key] })),
      });
      continue;
    }

    if (type === 'BUTTONS') {
      const buttons = meta.buttons ?? [];
      const urlActions = (twilio.actions ?? []).filter((action) => (action.type ?? '').toUpperCase() === 'URL');
      const replyActions = (twilio.actions ?? []).filter(
        (action) => action.id && (!action.type || action.type.toUpperCase() === 'QUICK_REPLY'),
      );
      const codeActions = (twilio.actions ?? []).filter(
        (action) => (action.type ?? '').toUpperCase() === 'COPY_CODE',
      );
      let urlSeen = 0;
      let replySeen = 0;
      let codeSeen = 0;

      for (let index = 0; index < buttons.length; index++) {
        const button = buttons[index];
        const buttonType = button.type.toUpperCase();
        if (buttonType === 'URL') {
          const action = urlActions[urlSeen++];
          if (variableOccurrences(button.url).length === 0) continue;
          const keys = variableOccurrences(action?.url);
          if (keys.length !== 1) {
            return { ok: false, reason: `URL 버튼 ${index} 의 변수를 Twilio 에서 하나로 찾지 못했다` };
          }
          const text = variables[keys[0]];
          if (text === undefined || text === null) {
            return { ok: false, reason: `URL 버튼 변수 {{${keys[0]}}} 가 비었다` };
          }
          components.push({
            type: 'button',
            sub_type: 'url',
            index: String(index),
            parameters: [{ type: 'text', text }],
          });
        } else if (buttonType === 'QUICK_REPLY') {
          const action = replyActions[replySeen++];
          // payload 를 싣지 않으면 Meta 는 버튼 탭 웹훅에 버튼 문구를 넣는다 → Twilio 때의 id 를 그대로 싣는다.
          if (!action?.id) continue;
          components.push({
            type: 'button',
            sub_type: 'quick_reply',
            index: String(index),
            parameters: [{ type: 'payload', payload: action.id }],
          });
        } else if (buttonType === 'COPY_CODE') {
          const action = codeActions[codeSeen++];
          const code = action?.code ? substitute(action.code, variables) : null;
          if (!code) return { ok: false, reason: `코드 복사 버튼 ${index} 의 코드를 찾지 못했다` };
          components.push({
            type: 'button',
            sub_type: 'copy_code',
            index: String(index),
            parameters: [{ type: 'coupon_code', coupon_code: code }],
          });
        }
        // PHONE_NUMBER · 고정 URL · VOICE_CALL 은 인자가 없다.
      }
    }
    // FOOTER 는 변수를 쓸 수 없다(Meta 규칙) — 인자가 없다.
  }

  return {
    ok: true,
    template: {
      name: template.name,
      language: template.language,
      components,
      ...(template.category ? { category: template.category } : {}),
    },
  };
}
