import { callGraph, graphRoot, GRAPH_TIMEOUT_MS, type GraphError } from './graph';

/**
 * 템플릿 헤더 이미지 올리기. Cloud API 는 이미지 헤더 템플릿을 만들 때 URL 이 아니라 **Resumable Upload API 가 준
 * handle** 을 예시로 받는다(문서: "You must upload all media with the Resumable Upload API").
 *
 * 1. `POST /{app-id}/uploads?file_name&file_length&file_type` → `{ id: "upload:…" }`
 * 2. `POST /{upload-session-id}` (헤더 `Authorization: OAuth <token>` · `file_offset: 0`, 본문 = 바이트) → `{ h }`
 *
 * 문서 예시는 사용자 토큰이지만 시스템 사용자 토큰으로도 된다 — 12-10 실호출(두 단계 모두 `OAuth` 헤더, 세션 id 는
 * `upload:…`)로 만든 handle 로 이미지 헤더 템플릿이 PENDING 으로 만들어졌다.
 */

/**
 * 받는 이미지 상한. 템플릿 헤더 이미지 상한은 문서(템플릿 · 업로드 쪽)에 없어서, WhatsApp 이미지 메시지 상한(5MB)을
 * 우리 상한으로 둔다.
 */
export const TEMPLATE_IMAGE_MAX_BYTES = 5 * 1024 * 1024;

export interface TemplateImage {
  data: Uint8Array;
  /** 업로드 API 가 받는 이미지 형식 중 템플릿 헤더에 쓰는 둘. */
  mimeType: 'image/jpeg' | 'image/png';
  fileName: string;
}

export type FetchTemplateImageResult = { ok: true; image: TemplateImage } | { ok: false; reason: string };

/** 바이트 첫머리로 형식을 정한다 — 응답 Content-Type 은 저장소 설정에 따라 틀릴 수 있다. */
function sniffImageType(data: Uint8Array): TemplateImage['mimeType'] | null {
  if (data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return 'image/jpeg';
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (data.length >= png.length && png.every((byte, index) => data[index] === byte)) return 'image/png';
  return null;
}

function fileNameFor(url: URL, mimeType: TemplateImage['mimeType']): string {
  let last = url.pathname.split('/').pop() ?? '';
  try {
    last = decodeURIComponent(last);
  } catch {
    // 잘못된 % 표기는 그대로 둔다 — 아래에서 허용 글자만 남긴다.
  }
  const base = last.replace(/[^A-Za-z0-9._-]+/g, '_');
  const extension = mimeType === 'image/png' ? '.png' : '.jpg';
  const stem = base.replace(/\.[A-Za-z0-9]+$/, '') || 'header';
  return `${stem.slice(0, 100)}${extension}`;
}

/**
 * 호스트가 준 이미지 URL 을 내려받는다. URL 신뢰 판정(우리 저장소인가)은 호스트가 이미 했다 — 여기서는 https 인지,
 * 리다이렉트로 다른 곳에 가지 않는지, 형식 · 크기만 본다. 실패는 던지지 않고 사유로 돌려준다.
 */
export async function fetchTemplateImage(
  url: string,
  options: { fetchImpl?: typeof fetch; maxBytes?: number } = {},
): Promise<FetchTemplateImageResult> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const maxBytes = options.maxBytes ?? TEMPLATE_IMAGE_MAX_BYTES;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { ok: false, reason: '헤더 이미지 주소 형식이 아닙니다' };
  }
  if (parsed.protocol !== 'https:') return { ok: false, reason: '헤더 이미지는 https 주소여야 합니다' };

  let response: Response;
  try {
    response = await fetchImpl(parsed.toString(), {
      redirect: 'error',
      signal: AbortSignal.timeout(GRAPH_TIMEOUT_MS),
    });
  } catch (error) {
    return {
      ok: false,
      reason: `헤더 이미지를 내려받지 못했습니다: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
  if (!response.ok) return { ok: false, reason: `헤더 이미지를 내려받지 못했습니다(HTTP ${response.status})` };

  const declared = Number(response.headers.get('content-length') ?? '');
  if (Number.isFinite(declared) && declared > maxBytes) {
    return { ok: false, reason: `헤더 이미지가 ${Math.floor(maxBytes / 1024 / 1024)}MB 를 넘습니다` };
  }
  const data = new Uint8Array(await response.arrayBuffer());
  if (data.length === 0) return { ok: false, reason: '헤더 이미지가 비어 있습니다' };
  if (data.length > maxBytes) {
    return { ok: false, reason: `헤더 이미지가 ${Math.floor(maxBytes / 1024 / 1024)}MB 를 넘습니다` };
  }
  const mimeType = sniffImageType(data);
  if (!mimeType) return { ok: false, reason: '헤더 이미지는 jpeg · png 만 됩니다' };

  return { ok: true, image: { data, mimeType, fileName: fileNameFor(parsed, mimeType) } };
}

export type UploadTemplateMediaResult =
  | { ok: true; handle: string }
  | { ok: false; step: 'session' | 'upload'; httpStatus: number; error: GraphError | null };

export async function uploadTemplateMedia(
  args: { appId: string; accessToken: string; graphApiVersion?: string; image: TemplateImage },
  fetchImpl: typeof fetch = fetch,
): Promise<UploadTemplateMediaResult> {
  const root = graphRoot(args.graphApiVersion);
  const query = new URLSearchParams({
    file_name: args.image.fileName,
    file_length: String(args.image.data.length),
    file_type: args.image.mimeType,
  });
  const session = await callGraph<{ id?: unknown }>(
    `${root}/${encodeURIComponent(args.appId)}/uploads?${query.toString()}`,
    { method: 'POST', accessToken: args.accessToken, authScheme: 'OAuth' },
    fetchImpl,
  );
  const sessionId = session.body?.id;
  if (!session.ok || typeof sessionId !== 'string' || !sessionId.startsWith('upload:')) {
    return {
      ok: false,
      step: 'session',
      httpStatus: session.httpStatus,
      error: session.error ?? { message: '업로드 세션 id 가 없습니다' },
    };
  }

  // 문서 응답은 `upload:<UPLOAD_SESSION_ID>` — 받은 그대로 경로에 쓴다(뒤에 쿼리가 붙어 와도 깨지지 않게 인코딩하지 않는다).
  const uploaded = await callGraph<{ h?: unknown }>(
    `${root}/${sessionId}`,
    {
      method: 'POST',
      accessToken: args.accessToken,
      authScheme: 'OAuth',
      headers: { file_offset: '0' },
      rawBody: args.image.data,
    },
    fetchImpl,
  );
  const handle = uploaded.body?.h;
  if (!uploaded.ok || typeof handle !== 'string' || !handle) {
    return {
      ok: false,
      step: 'upload',
      httpStatus: uploaded.httpStatus,
      error: uploaded.error ?? { message: '업로드 handle 이 없습니다' },
    };
  }
  return { ok: true, handle };
}
