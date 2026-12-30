import Twilio from 'twilio';
import type { ApprovalStatus } from '../../interfaces/master-template.interface';
import { type CreateTemplateInput, type CreateTemplateResult, type ListTemplatesOptions, type ManagedTemplate, type SubmitForReviewInput, type TemplateManager, type TemplateReview, type TwilioTemplateAccount } from './types';
/**
 * Twilio Content API 구현. MW `wa-template.service.ts`(수정이 다 든 사본)를 옮겼다 — snake_case 이름(MD-794) ·
 * 이름 없는 콘텐츠(MW-182) · 심사 정보 위치(MW-184) · 인증 거부(MW-208 · MW-214) · 최신순(MW-269) · 헤더 이미지와
 * 심사 자동 제출(MW-203). 어느 병원 계정을 쓸지(글로벌 폴백 여부)는 호스트가 정해 넘긴다.
 */
export type TwilioClient = ReturnType<typeof Twilio>;
/**
 * 목록 한 쪽의 크기. 주지 않으면 Twilio 가 50개씩 나눠 주는데, 쪽 경계에서 어떤 행은 두 번 오고 그만큼 다른 행이
 * 빠진다 — 총 건수는 맞아 보인다(MV-1028, 12-30 운영 실측: 147개 중 5개 누락). 최신순 정렬을 줘도 가끔 빠진다.
 * 한 쪽에 다 담기면 생기지 않는다. Twilio 상한은 1000.
 */
export declare const TWILIO_CONTENT_PAGE_SIZE = 500;
/** 외부 응답 필드를 문자열로 좁힌다 — 비문자열은 빈 문자열(MW-182: 이름 없는 콘텐츠가 null 로 온다). */
export declare function twilioText(value: unknown): string;
/** Content `types` 에서 본문을 꺼낸다. `twilio/text` · `twilio/media` · 카드 어느 것이든 첫 `body`. */
export declare function extractTwilioBody(types: unknown): string;
/**
 * Twilio 심사 정보(whatsapp 객체) → 심사 상태. v1 단건(`approvalFetch`)과 v2 목록(`contentAndApprovals`)이 같은
 * 모양을 준다. 정보가 없을 때의 상태만 호출부가 정한다 — 목록은 "넣은 적 없음", 단건은 "확인 불가"(MW-184).
 * `rejection_reason` 은 snake_case 로 오지만 SDK 버전에 따라 camelCase 도 있어 둘 다 본다.
 */
export declare function parseTwilioApproval(source: unknown, fallback: ApprovalStatus): TemplateReview;
export declare function isTwilioAuthError(error: unknown): boolean;
export declare class TwilioTemplateManager implements TemplateManager {
    readonly provider: "twilio";
    private readonly client;
    constructor(account: TwilioTemplateAccount, options?: {
        client?: TwilioClient;
    });
    list(options?: ListTemplatesOptions): Promise<ManagedTemplate[]>;
    /**
     * MW-269: 최신 수정순. `sortByDate` 는 SDK(5.12)와 Twilio OpenAPI 에 있지만 허용값은 문서에 없다 — `DESC` 가
     * 거부되면(400) 정렬 없이 한 번 더 받는다. 정렬 하나 때문에 목록이 막히면 안 된다.
     */
    private listNewestFirst;
    get(id: string): Promise<ManagedTemplate | null>;
    create(input: CreateTemplateInput): Promise<CreateTemplateResult>;
    submitForReview(id: string, input: SubmitForReviewInput): Promise<TemplateReview>;
    getReview(id: string): Promise<TemplateReview>;
    delete(id: string): Promise<'deleted' | 'absent'>;
}
//# sourceMappingURL=twilio-template-manager.d.ts.map