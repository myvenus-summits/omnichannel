export declare function isMetaMediaUrl(url: string): boolean;
export interface DownloadedMedia {
    data: Buffer;
    mimeType: string;
}
/**
 * 수신 미디어 내려받기. Cloud API 는 URL 이 아니라 id 를 준다 — `GET /{media_id}` 로 URL 을 묻고,
 * 그 URL 도 토큰을 붙여야 열린다(두 번 호출이 규격이다). URL 은 5분 뒤 만료된다.
 *
 * 실패는 `null` 이다(만료 · 삭제 · 권한 · 네트워크). 호출부가 미디어 없이 메시지를 저장한다.
 */
export declare function downloadWhatsAppMedia(mediaId: string, accessToken: string, options?: {
    graphApiVersion?: string;
    fetchImpl?: typeof fetch;
    maxBytes?: number;
}): Promise<DownloadedMedia | null>;
//# sourceMappingURL=media.d.ts.map