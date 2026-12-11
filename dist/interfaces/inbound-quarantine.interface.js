"use strict";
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
Object.defineProperty(exports, "__esModule", { value: true });
//# sourceMappingURL=inbound-quarantine.interface.js.map