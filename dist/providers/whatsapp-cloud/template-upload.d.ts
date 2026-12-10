import { type GraphError } from './graph';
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
export declare const TEMPLATE_IMAGE_MAX_BYTES: number;
export interface TemplateImage {
    data: Uint8Array;
    /** 업로드 API 가 받는 이미지 형식 중 템플릿 헤더에 쓰는 둘. */
    mimeType: 'image/jpeg' | 'image/png';
    fileName: string;
}
export type FetchTemplateImageResult = {
    ok: true;
    image: TemplateImage;
} | {
    ok: false;
    reason: string;
};
/**
 * 호스트가 준 이미지 URL 을 내려받는다. URL 신뢰 판정(우리 저장소인가)은 호스트가 이미 했다 — 여기서는 https 인지,
 * 리다이렉트로 다른 곳에 가지 않는지, 형식 · 크기만 본다. 실패는 던지지 않고 사유로 돌려준다.
 */
export declare function fetchTemplateImage(url: string, options?: {
    fetchImpl?: typeof fetch;
    maxBytes?: number;
}): Promise<FetchTemplateImageResult>;
export type UploadTemplateMediaResult = {
    ok: true;
    handle: string;
} | {
    ok: false;
    step: 'session' | 'upload';
    httpStatus: number;
    error: GraphError | null;
};
export declare function uploadTemplateMedia(args: {
    appId: string;
    accessToken: string;
    graphApiVersion?: string;
    image: TemplateImage;
}, fetchImpl?: typeof fetch): Promise<UploadTemplateMediaResult>;
//# sourceMappingURL=template-upload.d.ts.map