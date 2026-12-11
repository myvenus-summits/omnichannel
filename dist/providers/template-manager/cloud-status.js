"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.toCloudApprovalStatus = toCloudApprovalStatus;
/**
 * Meta 템플릿 상태 → 패키지 어휘. 목록 API 의 `status` 와 템플릿 상태 웹훅의 `event` 가 같은 표를 쓴다.
 *
 * 표에 없는 값은 `unknown` 이다 — 웹훅 `event` 에는 상태가 아니라 사건인 값(`FLAGGED` · `REINSTATED` ·
 * `LOCKED` · `LIMIT_EXCEEDED` · `ARCHIVED` …)도 온다. 이것을 짐작해 `approved` 로 접으면 정지된 템플릿으로
 * 보내게 된다. 원래 값은 `providerStatus` 로 따로 넘긴다.
 */
const CLOUD_STATUS = {
    APPROVED: 'approved',
    PENDING: 'pending',
    IN_APPEAL: 'pending',
    REJECTED: 'rejected',
    PAUSED: 'paused',
    DISABLED: 'disabled',
    PENDING_DELETION: 'deleted',
    DELETED: 'deleted',
};
function toCloudApprovalStatus(raw) {
    return raw ? (CLOUD_STATUS[raw.toUpperCase()] ?? 'unknown') : 'unknown';
}
//# sourceMappingURL=cloud-status.js.map