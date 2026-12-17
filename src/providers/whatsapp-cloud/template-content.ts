import type { CloudTemplateDefinition } from './template-mapping';

/**
 * 호스트 마스터 템플릿(Twilio Content 모양 `types`) ↔ Cloud API 템플릿. 외부 호출 없이 값만 다룬다.
 *
 * 호스트가 Cloud 메시징 계정에 템플릿을 **직접** 만들 때(Twilio 가 옮겨 둔 것이 아닌 것) 쓴다. MD(AXRND-190)에서
 * 짓고 MV(AXRND-189)와 같이 쓰려고 옮겼다.
 *
 * 마스터의 `types` 를 정본으로 둔다 — Cloud 번호에 만들 때도, 보낼 때도 같은 `types` 에서 꺼낸다. 변수 번호는
 * `buildCloudTemplateFromTwilioContent` 와 같은 규칙으로 **본문에 나온 순서** 1..n 으로 다시 매긴다. Twilio 가 Meta 에
 * 등록할 때도 같은 규칙이었다(12-10 실측 67/67) — 그래서 보낼 때 그 함수가 마스터 `types` 와 이 정의로 인자를 정확히
 * 다시 만든다.
 *
 * 지원 범위: 본문만(`twilio/text`) · 이미지 헤더 + 본문(`twilio/media`). 빠른 답장 · 카드 · 버튼은 템플릿 관리자
 * (`createTemplateManager`)의 생성이 아직 받지 않는다 — 사유와 함께 거절한다(틀린 모양으로 심사에 보내지 않는다).
 * 이미지 주소는 상수(`https://…/a.jpg`)와 변수 자리(`https://…/{{3}}`)를 둘 다 받는다.
 */

/** template-mapping 의 TOKEN 과 같은 규칙(숫자 변수만). `{{clinicGoogleMapsUrl}}` 같은 치환 토큰은 변수가 아니다. */
const VARIABLE = /\{\{\s*(\d+)\s*\}\}/g;

const SUPPORTED_TYPES = ['twilio/text', 'twilio/media'] as const;
type SupportedType = (typeof SUPPORTED_TYPES)[number];

interface PickedType {
  key: SupportedType;
  body: string;
  media: string | null;
}

export interface CloudTemplateDraft {
  /** Meta 에 올릴 본문 — 변수를 나온 순서대로 `{{1}}`..`{{n}}` 으로 다시 매겼다. */
  body: string;
  /** 다시 매긴 번호 → 심사용 예시 값. */
  examples: Record<string, string>;
  /** 이미지 헤더 심사용 샘플(https). 본문만인 템플릿은 없다. */
  headerImageUrl?: string;
}

export type CloudTemplateDraftResult =
  | { ok: true; draft: CloudTemplateDraft }
  | { ok: false; reason: string };

function pickType(
  types: Record<string, unknown> | null | undefined,
): { ok: true; picked: PickedType } | { ok: false; reason: string } {
  const keys = Object.keys(types ?? {});
  const supported = keys.filter((key): key is SupportedType =>
    (SUPPORTED_TYPES as readonly string[]).includes(key),
  );
  if (keys.length !== 1 || supported.length !== 1) {
    return {
      ok: false,
      reason: `Cloud 번호에는 본문 · 이미지 헤더 템플릿만 만들 수 있습니다(이 템플릿: ${keys.join(', ') || '종류 없음'})`,
    };
  }
  const value = (types as Record<string, unknown>)[supported[0]] as
    | { body?: unknown; media?: unknown }
    | null
    | undefined;
  const body = typeof value?.body === 'string' ? value.body : '';
  if (!body.trim()) {
    return { ok: false, reason: '템플릿 본문이 비어 있습니다' };
  }
  if (supported[0] === 'twilio/text') {
    return { ok: true, picked: { key: supported[0], body, media: null } };
  }
  const media = Array.isArray(value?.media) ? value.media : [];
  if (media.length !== 1 || typeof media[0] !== 'string' || !media[0]) {
    return { ok: false, reason: '이미지 헤더 템플릿의 이미지 주소가 하나가 아닙니다' };
  }
  return { ok: true, picked: { key: supported[0], body, media: media[0] } };
}

function renumber(
  body: string,
  samples: Readonly<Record<string, unknown>>,
): { body: string; examples: Record<string, string> } {
  let count = 0;
  const examples: Record<string, string> = {};
  const renumbered = body.replace(VARIABLE, (_whole, key: string) => {
    count += 1;
    const sample = samples[key];
    // Meta 심사는 변수마다 예시를 요구한다. 비면 `sample_<원래 번호>` 로 메운다.
    examples[String(count)] =
      typeof sample === 'string' && sample.trim() ? sample.trim() : `sample_${key}`;
    return `{{${count}}}`;
  });
  return { body: renumbered, examples };
}

/** 마스터 `types` + 샘플 변수 → Cloud 템플릿 생성 입력(`TemplateManager.create` 의 body · variables · headerImageUrl). */
export function cloudDraftFromTwilioTypes(
  types: Record<string, unknown> | null | undefined,
  sampleVariables: Readonly<Record<string, unknown>> | null | undefined,
): CloudTemplateDraftResult {
  const picked = pickType(types);
  if (!picked.ok) return picked;
  const samples = sampleVariables ?? {};
  const { body, examples } = renumber(picked.picked.body, samples);
  if (!picked.picked.media) return { ok: true, draft: { body, examples } };

  let unresolved = false;
  const headerImageUrl = picked.picked.media.replace(VARIABLE, (_whole, key: string) => {
    const sample = samples[key];
    if (typeof sample !== 'string' || !sample.trim()) {
      unresolved = true;
      return '';
    }
    // 보낼 때(buildCloudTemplateFromTwilioContent)도 파일명을 그대로 넣는다 — 같은 규칙으로 만든다.
    return sample.trim();
  });
  if (unresolved) {
    return {
      ok: false,
      reason: '이미지 헤더의 샘플 파일명이 없습니다(승인용 샘플 이미지가 필요합니다)',
    };
  }
  let parsed: URL | null = null;
  try {
    parsed = new URL(headerImageUrl);
  } catch {
    parsed = null;
  }
  if (!parsed || parsed.protocol !== 'https:') {
    return { ok: false, reason: '이미지 헤더 샘플 주소가 https 가 아닙니다' };
  }
  return { ok: true, draft: { body, examples, headerImageUrl } };
}

/**
 * 마스터 `types` → 보낼 때 쓸 Cloud 템플릿 정의(구성 요소 모양). 만들 때(`cloudDraftFromTwilioTypes`)와 같은 모양이라
 * Meta 목록을 다시 읽지 않는다. `buildCloudTemplateFromTwilioContent({ types }, 정의, 변수)` 로 발송 인자를 만든다.
 * 지원하지 않는 종류면 null.
 */
export function cloudDefinitionFromTwilioTypes(
  types: Record<string, unknown> | null | undefined,
  name: string,
  language: string,
  /** 마스터 분류. MARKETING 이면 발송이 Marketing Messages API 로 간다(발송 템플릿에 실린다). */
  category?: string | null,
): CloudTemplateDefinition | null {
  const picked = pickType(types);
  if (!picked.ok) return null;
  const { body } = renumber(picked.picked.body, {});
  return {
    name,
    language,
    ...(category ? { category } : {}),
    parameter_format: 'POSITIONAL',
    components: [
      ...(picked.picked.media ? [{ type: 'HEADER', format: 'IMAGE' }] : []),
      { type: 'BODY', text: body },
    ],
  };
}
