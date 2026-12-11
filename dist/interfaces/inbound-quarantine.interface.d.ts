/**
 * 수신 영구 실패 격리 (AXRND-188 3차 ③).
 *
 * Meta 는 200 을 받지 못하면 같은 요청을 다시 보낸다. 잠깐의 장애(배포 · DB 순단)는 그 재전송으로 저절로
 * 복구되지만, 처리할 수 없는 이벤트 하나(우리 코드 버그 · 데이터 이상)는 매번 다시 실패한다:
 *
 * - WhatsApp Cloud API: 최대 7일 재전송한 뒤 버린다. 기록 조회 API 가 없어 다시 받을 길이 없다.
 * - Instagram(Messenger Platform): 전달 실패가 1시간 이어지면 **앱의 웹훅 구독을 해제한다** — 그 계정의
 *   모든 DM 이 끊긴다(Messenger 웹훅 문서 「Webhooks Delivery Retry」).
 *
 * 그래서 처리에 실패한 이벤트가 **충분히 오래됐으면**(재전송으로도 안 풀렸으면) 그 이벤트 하나만 호스트
 * 저장소에 넘기고 웹훅은 200 으로 끝낸다. 원인을 고친 뒤 `WebhookService.replayQuarantinedEvent` 로 되살린다.
 */
export type InboundQuarantineSource = 'whatsapp_cloud' | 'instagram';
/** 격리된 이벤트 하나. **고객 원문(번호 · 본문)이 `payload` 에 들어 있다** — 호스트 DB 에만 두고 로그 · 알림에 싣지 않는다. */
export interface QuarantinedInboundEvent {
    source: InboundQuarantineSource;
    /** `message` · `status_update` · `reaction` · `template`(템플릿 웹훅) 등. */
    kind: string;
    /** 공급사 메시지 id(wamid · Instagram mid) · 템플릿 id. 없으면 null. 호스트 저장소의 중복 판정 키로 쓸 수 있다. */
    externalId: string | null;
    /** 이벤트가 생긴 시각(Meta `timestamp`). 나이는 이 값으로 잰다. */
    occurredAt: Date;
    quarantinedAt: Date;
    /** 격리 시점의 나이(ms). */
    ageMs: number;
    /** 마지막 실패 사유(6자리 이상 숫자열은 가렸다). */
    error: string;
    /**
     * 이 이벤트 하나만 담은 웹훅 본문 — 원래 요청과 같은 모양이다. `replayQuarantinedEvent({ source, payload })`
     * 로 그대로 다시 처리한다. JSON 으로 저장해도 된다.
     */
    payload: unknown;
}
export interface InboundQuarantineOptions {
    /**
     * 격리 저장. 이 함수가 끝나야(커밋돼야) 웹훅이 200 이 된다. 던지면 격리하지 못한 것으로 보고 500 으로 끝내
     * 재전송을 기다린다. 같은 이벤트가 두 번 들어올 수 있다(재전송이 처리 중인 요청과 겹칠 때) — `source` +
     * `externalId` 로 덮어쓰거나 무시한다.
     */
    store: (item: QuarantinedInboundEvent) => Promise<void>;
    /**
     * 이벤트가 생긴 지 이만큼 지난 뒤에도 처리에 실패하면 격리한다. 그 전의 실패는 지금처럼 500 → 재전송.
     * - `whatsappCloud` 기본 1시간 — 재전송이 7일 이어지므로 잠깐의 장애를 재전송으로 넘길 여유를 둔다.
     * - `instagram` 기본 10분 — 1시간 실패가 이어지면 구독이 해제되므로 그보다 한참 앞에서 끊는다. 1시간에
     *   가깝게 올리지 않는다.
     */
    afterMs?: {
        whatsappCloud?: number;
        instagram?: number;
    };
}
//# sourceMappingURL=inbound-quarantine.interface.d.ts.map