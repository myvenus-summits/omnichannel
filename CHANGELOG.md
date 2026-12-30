# Changelog

All notable changes to this project will be documented in this file.

## [1.22.4] - 2026-12-30

### Fixed

- Twilio 템플릿 목록이 일부를 빠뜨리고 그만큼 다른 템플릿을 두 번 돌려주던 것. (MV-1028)
  - 쪽 크기를 주지 않아 Twilio 가 50개씩 나눠 줬고, 쪽 경계에서 행이 겹치거나 빠졌다. 총 건수는 맞아 보인다(12-30 운영 실측: 164개 중 1~15개, 118개 중 1~2개).
  - `TwilioContentClient.listAll` 과 상한 없이 부른 `TwilioTemplateManager.list` 가 500개씩 받는다. 같은 계정에서 누락 0.

### 소비처가 알아야 할 것

- 바꿀 코드는 없다. `limit` 을 주는 호출은 예전과 같다 — SDK 가 그 값을 쪽 크기로도 쓴다.
- 템플릿이 500개를 넘는 계정은 다시 나뉜다(지금 가장 많은 계정이 164개).

## [1.22.3] - 2026-12-30

### Fixed

- 채널 토큰이 만료됐으면 Instagram 이름 조회(`fetchUserProfile`)를 부르지 않는다. (MW-401)
  - 꺼 둔 채널은 토큰을 갱신하지 않아 만료된 채로 남는데, 메시지는 계속 들어온다. 받을 때마다 401 이 정해진 조회를 두 번 하고 그 응답을 기다린 뒤에야 실시간 알림을 보냈다(12-30 MW 운영 24시간 52건).
  - 메시지 저장 · 실시간 알림 · 훅은 그대로다. 이름만 비어 있고, 토큰을 다시 넣으면 다음 메시지부터 채운다.

### 소비처가 알아야 할 것

- `channelCredentialsResolver` 가 `meta.accessTokenExpiresAt`(Date)을 돌려줄 때만 켜진다. 주지 않거나 null 이면 예전과 같다.
- 발송에는 쓰지 않는다. 만료된 토큰으로 보내면 예전처럼 Meta 오류가 그대로 돌아온다.

## [1.22.2] - 2026-12-30

### Fixed

- Cloud API 호출이 연결 단계에서 실패하면 한 번 다시 시도한다. (AXRND-509)
  - 12-30 MD 대량 발송에서 471명 중 10명이 `fetch failed` 로 끝났다. 요청이 나가기 전에 끊긴 것이라 Meta 에는 기록이 없었다.
  - 다시 시도하는 것은 연결이 맺어지지 않은 오류뿐이다(`connect` · `getaddrinfo` 실패). 요청이 나간 뒤 끊긴 오류와 시간 초과는 Meta 가 받았을 수 있어 예전처럼 바로 실패로 돌려준다 — 중복 발송이 생기지 않는다.
  - 300ms 쉬고 한 번만 다시 보낸다. 두 시도가 호출 상한 10초를 나눠 쓰므로, 첫 시도가 5초를 넘겨 실패했으면 다시 보내지 않는다.
- 네트워크 오류 문구에 원인 코드를 붙인다 — `fetch failed` → `fetch failed (ETIMEDOUT, ENETUNREACH)`.

### 소비처가 알아야 할 것

- `SendMessageResult.error` 의 네트워크 오류 문구가 길어진다. `fetch failed` 와 정확히 같은지 비교하던 코드는 앞부분만 본다.
- 발송을 다시 시도하면 `WhatsAppCloudAdapter` 가 경고 로그를 한 줄 남긴다(`연결 실패로 다시 시도함`). 성공해도 남으므로 이 줄로 발송의 연결 실패 빈도를 센다. 템플릿 · 미디어 조회의 재시도는 로그 없이 `retriedAfter` 로만 돌려준다.
- 재시도가 제때 되려면 주소별 연결 대기(`net.setDefaultAutoSelectFamilyAttemptTimeout`)를 늘린 호스트는 5초보다 짧게 둔다.

## [1.22.1] - 2026-12-29

### Fixed

- 로그에 고객 번호 · 이름 · 메시지 본문을 남기지 않는다. (MD-772)
  - `OmnichannelGateway` 가 소켓 payload 를 통째로 적던 로그 4곳(새 메시지 · 대화 갱신 · 리액션 · 메시지 상태)은 이벤트 이름과 대화 · 메시지 id, 상태 · 오류 코드만 남긴다.
  - Cloud API 메시지 id(`wamid.…`)는 base64 안에 고객 번호를 담고 있다. 패키지 로그에는 끝 12자리만 남긴다(`wamid.…NEU1RjZBNwA=`). Twilio SID · Instagram mid 는 그대로 남긴다.
  - `InstagramAdapter` 의 프로필 조회 · 광고 유입 · 수신 동의 로그 6곳은 Instagram 사용자 id 를 끝 4자리만 남기고, 사용자 이름은 남기지 않는다.
  - 공급사 · 호스트 오류를 그대로 넘기던 로그(발송 · 조회 · 웹훅 처리 실패, 실패 상태의 오류 문구)는 번호를 가린 문자열로 남긴다. Twilio 오류 문구에는 수신 번호가 실려 온다.
  - 웹훅 처리 실패 · 격리(`inbound_event_quarantined`) 로그의 메시지 id 도 같은 모양으로 맞췄다. 끝 8자리는 서로 다른 메시지끼리 자주 겹쳤다. 표식 문자열은 그대로라 알람 필터는 바꾸지 않는다.
  - 숫자열을 가리는 기준을 6자리에서 8자리로 올렸다. Meta 오류 코드(`131047`) · `error_subcode` 가 로그에 그대로 남는다.

### 소비처가 알아야 할 것

- 소켓 이벤트 이름 · payload, 저장하는 값, 훅에 넘기는 값은 바뀌지 않는다. 로그 문구만 바뀐다.
- 로그의 `wamid` 로 메시지를 찾을 때는 끝자리로 찾는다(`channel_message_id LIKE '%<끝 12자리>'`).
- 1.21.1 이하에서 올리면 1.22.0 의 서명 없는 Twilio 웹훅 거부도 함께 들어간다 — 아래 1.22.0 의 '소비처가 알아야 할 것'을 먼저 본다.

## [1.22.0] - 2026-12-23

### Changed

- Twilio 수신(`POST /webhooks/twilio`) · 상태 콜백(`POST /webhooks/twilio/status`)이 서명(`X-Twilio-Signature`) 또는 검증할 토큰이 없는 요청을 환경과 무관하게 401 로 거부한다. 1.21.1 까지는 `NODE_ENV=production` 에서만 거부해서, staging 처럼 밖에서 닿는 비운영 환경이 서명 없는 요청으로 대화 · 메시지를 만들었다(12-23 mywave staging 에서 재현). (MW-387)
  - 운영 동작은 바뀌지 않는다 — 운영은 이미 거부하고 있었다.
  - 서명이 있는데 틀린 요청은 예전처럼 어느 환경에서나 401 이다.

### Added

- 모듈 옵션 `allowUnsignedTwilioWebhooks`(기본 `false`) — 서명 없는 Twilio 웹훅을 받는다. 로컬 개발 전용이고 `NODE_ENV=production` 에서는 켜도 무시한다.

### 소비처가 알아야 할 것

- staging · 로컬에서 서명 없이 Twilio 웹훅을 흉내 내던 호출(curl · QA 스크립트)은 401 이 된다. 그 번호의 토큰으로 서명을 붙이거나(`twilio` 의 `getExpectedTwilioSignature(authToken, url, body)` — url 은 `appUrl` + 경로), 로컬이면 `allowUnsignedTwilioWebhooks: true` 를 준다.
- Twilio 토큰이 없는 비운영 환경(공용 `twilio.authToken` 도 병원별 토큰도 없음)은 서명이 붙은 진짜 웹훅도 401 이 된다 — 검증할 수 없는 요청은 받지 않는다.
- 핀을 올리기 전에 호스트별로 볼 것(12-23 조사):
  - datahub-server — `docs/external/pg-qa-test.md` · `pg-demo-checklist.md` 의 staging 결제 QA · 시연 절차가 서명 없는 curl 로 수신 웹훅을 친다. 핀을 올리는 PR 에서 그 절차를 서명 붙는 방식으로 바꾼다.
  - myderma-server — staging 에 `APP_URL` · `TWILIO_AUTH_TOKEN` 이 주입돼 있지 않다. 병원별 토큰도 없으면 staging 의 Twilio 웹훅은 전부 401 이다.
  - mywave-server — 걸리는 절차 없음.
- 같은 라우트에 덧붙인 호스트 미들웨어(수신거부 키워드 등)는 컨트롤러보다 먼저 돈다. 이 변경은 컨트롤러의 저장만 막는다.

## [1.21.1] - 2026-12-22

### Changed

- WhatsApp Cloud 호출의 기본 Graph API 버전을 `v21.0` 에서 `v27.0` 으로 올렸다(`DEFAULT_GRAPH_API_VERSION`). v21.0 은 2027-01-21 에 끝난다. 발송 · 마케팅 메시지 · 템플릿 조회 · 생성 · 이미지 업로드 · 미디어 내려받기가 이 값을 쓴다. (AXRND-508)
  - 동작은 바뀌지 않는다. 우리 앱(myvenus-crm · myderma-crm)은 v21.0 · v26.0 으로 불러도 Meta 가 이미 v27.0 으로 올려 처리하고 있다 — 응답 헤더 `facebook-api-version: v27.0` · `x-ad-api-version-warning: … auto-upgraded to v27.0`(2026-12-22 staging · 운영 토큰으로 확인). 주소의 버전을 실제 처리 버전과 맞추는 변경이다.

### 소비처가 알아야 할 것

- `whatsappCloud.graphApiVersion` · 템플릿 계정의 `graphApiVersion` 을 직접 준 호스트는 그 값이 그대로 쓰인다. 주지 않은 호스트만 주소가 v27.0 으로 바뀐다.

## [1.21.0] - 2026-12-18

### Added

- WhatsApp Cloud API 의 번호 없는 고객(사용자 이름 · BSUID 전용)을 받고 답한다. 1.20.0 까지는 이 고객의 메시지를 저장하지 않고 건너뛰었다 — MD prod 에서 Twilio 로는 받던 문의가 Cloud 경로에서만 사라지는 것을 병행 대조로 확인했다(12-17 2건). (AXRND-507)
  - 수신: `from` 이 없으면 `messages[].from_user_id` 로 고객을 `whatsapp:<BSUID>` 로 가리킨다(`channelConversationId` · `contactIdentifier`). Twilio 가 같은 고객을 `From` 에 실어 준 모양과 같아서, 번호를 Cloud 로 바꿔도 Twilio 때 대화에 이어진다. 이름은 `contacts[]` 를 `wa_id` 또는 `user_id` 로 짝지어 찾는다. 메시지 `metadata.userId` 에 BSUID 를 싣고, 번호가 없으면 `waId` 를 싣지 않는다.
  - 번호가 있는 고객은 그대로 `whatsapp:+<숫자>` 다(BSUID 는 `metadata.userId` 에만).
  - 발송: 수신자가 `whatsapp:<BSUID>` 면 몸통에 `to` 대신 `recipient` 를 싣는다. 인증 템플릿(카테고리 `AUTHENTICATION`)은 BSUID 에게 보내지 않고 실패로 돌려준다(Meta 131062). `classifyWhatsAppError(131062)` = `invalid_recipient`.
  - 상태: `recipient_id`(번호)가 없으면 `recipient_user_id` 로 `contactIdentifier` 를 채운다. 상태 갱신은 예전처럼 메시지 id 로 맞춘다.
  - 루트 export `isBsuid` · `bsuidOfAddress` — 호스트가 `whatsapp:<BSUID>` 를 번호로 읽지 않게 가를 때 쓴다.
- 건너뛴 Cloud 항목(`SkippedCloudItem.keys`)에 최상위 키 이름을 싣고 경고 로그에 `keys=…` 로 남긴다(값은 싣지 않는다).

### Fixed

- Cloud 발송 수신자 변환이 숫자만 골라냈다 — `whatsapp:MY.1777…` 같은 BSUID 식별자가 번호 `1777…` 로 바뀌어 다른 번호로 갈 수 있었다. 이제 BSUID 는 그대로, BSUID 가 아닌데 글자가 섞인 식별자는 보내지 않고 실패로 돌려준다.

### 소비처가 알아야 할 것

- 번호 없는 고객은 BSUID 변경 알림(`system` · `user_changed_user_id`)이 오면 아직 식별자를 옮기지 않는다 — 건너뛴 항목 로그로만 남는다.
- 호스트가 `contactIdentifier` 에서 번호를 뽑는 곳(환자 자동 생성 등)은 `bsuidOfAddress(...) !== null` 로 먼저 가른다 — 숫자만 고르면 BSUID 숫자가 번호로 저장된다.
- BSUID 는 비즈니스 포트폴리오마다 다르다. 다른 포트폴리오의 번호로 보내면 Meta 가 거절한다.

## [1.20.0] - 2026-12-18

### Added

- `WhatsAppCloudAdapter.sendTemplate(to, template, variables, credentials, options?)` — 5번째 인자 `{ bizOpaqueCallbackData }` 를 몸통 `biz_opaque_callback_data` 로 싣는다. `/messages` · `/marketing_messages` 둘 다. 빈 값이면 싣지 않고, 512자(`BIZ_OPAQUE_CALLBACK_DATA_MAX_LENGTH`, Meta 메시지 참조 문서 · changelog)를 넘으면 Graph 를 부르지 않고 실패로 돌려준다. (AXRND-506)
- `MessageStatusHookEvent.bizOpaqueCallbackData: string | null` — Cloud 상태의 `statuses[].biz_opaque_callback_data` 를 그대로 넘긴다. 싣지 않았거나 Twilio · Instagram 이면 null. 정규화 이벤트 `status.bizOpaqueCallbackData` 도 같다.
  - 12-18 실측: MM API · Cloud API 발송 모두 `sent` · `delivered` · `read` 에 보낸 값 그대로 돌아왔다. `failed` 에 실리는지는 아직 못 쟀다 — 실려 오면 넘긴다.
- 루트 export `CloudTemplateSendOptions` · `BIZ_OPAQUE_CALLBACK_DATA_MAX_LENGTH`.

### 소비처가 알아야 할 것

- 선택 인자 · 새 칸만 더했다. 넘기지 않으면 몸통은 1.19.0 과 같다.
- 그 WABA 의 `messages` 를 구독한 앱은 모두 이 값을 받는다 — 번호 · 이름을 싣지 않고, 자기 값인지(환경 · 종류) 가린 뒤 쓴다.
- `MessageStatusHookEvent` 를 직접 만드는 테스트 · 대역은 `bizOpaqueCallbackData` 칸이 필요하다(타입 오류로 드러난다).

## [1.19.0] - 2026-12-17

### Added

- 루트 export `cloudDraftFromTwilioTypes` · `cloudDefinitionFromTwilioTypes` · `CloudTemplateDraft` · `CloudTemplateDraftResult` — 호스트 마스터 템플릿(Twilio Content 모양 `types`)을 Cloud 메시징 계정에 **직접** 만들고 보낼 때 쓰는 값 변환. MD(AXRND-190) 호스트 코드를 옮겼다 — MV(AXRND-189)가 같이 쓴다.
  - `cloudDraftFromTwilioTypes(types, 샘플 변수)` → `TemplateManager.create` 에 넣을 본문 · 예시 · 헤더 이미지. 변수는 본문에 나온 순서 1..n 으로 다시 매긴다(Twilio 가 Meta 에 올리던 규칙과 같다).
  - `cloudDefinitionFromTwilioTypes(types, 이름, 언어, 분류?)` → 보낼 때의 `CloudTemplateDefinition`. `buildCloudTemplateFromTwilioContent({ types }, 정의, 변수)` 로 발송 인자를 만든다 — Meta 목록을 다시 읽지 않는다.
  - 지원: `twilio/text` · `twilio/media`(이미지 헤더, 주소는 상수 · 변수 자리 둘 다). 그 밖의 종류는 사유와 함께 거절(`ok: false` · `null`).

### 소비처가 알아야 할 것

- 새 함수만 더했다. 쓰지 않으면 1.18.0 과 같다.

## [1.18.0] - 2026-12-11

### Added

- `onUserPreference(event)` — WhatsApp Cloud API 마케팅 수신 설정 웹훅(`user_preferences`)을 받는다. 고객이 WhatsApp 에서 마케팅 메시지를 끄면 `preference: 'stop'`, 다시 켜면 `'resume'`. 앱 웹훅 구독에 `user_preferences` field 를 켜야 온다. (AXRND-190)
  - 고객은 수신 메시지와 같은 `whatsapp:+<숫자>`(`contactIdentifier`). 사용자 이름만 쓰는 고객은 null 이고 `userId` 만 온다.
  - 실패는 템플릿 웹훅과 같다 — 500 → 재전송, 오래되면 `inboundQuarantine` 이 `kind: 'user_preference'` 로 격리. 로그 라벨에 고객 번호를 싣지 않는다.
- 루트 export `USER_PREFERENCES_FIELD` · `UserPreferenceHookEvent`. 내부 파서 결과 `userPreferenceEvents`.

### 소비처가 알아야 할 것

- 훅을 등록하지 않으면 1.17.0 과 같다(구독했다면 경고 로그 + 200).
- 웹훅은 늦거나 순서가 바뀌어 온다 — 최신 선택은 `occurredAt` 으로 가린다.

## [1.17.0] - 2026-12-11

### Added

- `whatsappCloud.marketingMessages`(기본 꺼짐) — 켜면 카테고리가 `MARKETING` 인 템플릿을 Marketing Messages API(`POST /{phone_number_id}/marketing_messages`)로 보낸다. utility · authentication · 카테고리를 모르는 템플릿은 `/messages` 그대로다(`/marketing_messages` 는 마케팅 템플릿만 받는다 — Meta 'Send marketing messages' 문서). (AXRND-190)
  - 몸통에 `product_policy: CLOUD_API_FALLBACK` 을 싣는다 — 메시징 계정이 MM API 온보딩 전이면 Meta 가 Cloud API 로 보낸다. 응답(`messages[0].id` = wamid)과 상태 웹훅 모양은 `/messages` 와 같다.
  - 발송 로그 라벨에 경로(`via marketing_messages` · `via messages`)를 싣는다 — Meta 는 상태 웹훅에서 경로를 가르려면 메시지 id 마다 경로를 남기라고 한다.
- `WhatsAppCloudTemplate.category` · `CloudTemplateDefinition.category` — `createTwilioMigratedTemplateResolver` · `buildCloudTemplateFromTwilioContent` 결과에 Meta 목록의 카테고리를 싣는다(이미 목록 조회가 읽던 칸). 발송 몸통에는 싣지 않는다.

### 소비처가 알아야 할 것

- 옵션을 켜지 않으면 1.16.0 과 같다.
- 카테고리는 resolver 목록 캐시(기본 10분) 기준이다. Meta 가 카테고리를 바꾸면 캐시가 지날 때까지 옛 경로로 간다 — 마케팅 → utility 로 바뀐 템플릿을 그사이 `/marketing_messages` 로 보내면 Meta 가 거부한다(실패로 돌아온다, 다시 보내지 않는다).
- `sendTemplateMessage('cloud:<언어>:<이름>')` 처럼 카테고리 없이 넘긴 템플릿은 늘 `/messages` 다.
- WhatsApp 관리자에서 'Cloud API 마케팅 끄기'(`disable_marketing_messages_on_cloud_api`)를 켠 계정은 `/messages` 마케팅이 131063 으로 거부된다 — 이 옵션을 켜고 보내야 한다.

## [1.16.0] - 2026-12-11

### Added

- 수신 영구 실패 격리 `inboundQuarantine: { store, afterMs? }` — WhatsApp Cloud API · Instagram 웹훅에서 처리에 실패한 이벤트가 생긴 지 기준 시간이 지났으면 그 이벤트 하나만 호스트 `store` 에 넘기고 웹훅을 200 으로 끝낸다. 기준 기본값은 WhatsApp 1시간, Instagram 10분(전달 실패가 1시간 이어지면 Meta 가 웹훅 구독을 해제한다 — Messenger 웹훅 문서). 그 전의 실패 · 시각을 모르는 이벤트 · 저장 실패는 지금처럼 500 → 재전송. (AXRND-188)
  - 격리 항목 `QuarantinedInboundEvent` 의 `payload` 는 그 이벤트 하나만 담은 원래 모양의 웹훅 본문이다 — `WebhookService.replayQuarantinedEvent({ source, payload })` 로 다시 처리한다. replay 는 다시 격리하지 않고 실패를 던진다.
  - 격리하면 고정 표식 `inbound_event_quarantined`(`INBOUND_QUARANTINE_LOG_MARKER`)로 ERROR 로그(알람용). 고객 번호 · 본문 · wamid 전체(번호를 담고 있다)는 싣지 않는다.
- `CloudWebhookEvent.occurredAt` · `source`, 템플릿 웹훅 이벤트의 `source`(내부 파서 결과).
- `InstagramAdapter.parseWebhookEvents(payload)` — 한 요청의 이벤트를 전부(시각 · 이벤트 하나짜리 본문 포함).

### Changed

- Cloud API · Instagram 웹훅: 한 이벤트가 실패해도 같은 요청의 나머지 이벤트를 계속 처리하고, 끝에 첫 실패를 올린다(500). 예전에는 첫 실패에서 멈춰 뒤 이벤트가 재전송 때까지 밀렸다. 템플릿 훅 실패도 같다.

### Fixed

- Instagram 웹훅이 한 요청에 묶여 온 이벤트 중 **첫 이벤트만** 처리하고 나머지를 200 과 함께 버리던 것. Graph 웹훅 문서는 최대 1,000건까지 묶어 보낸다고 적는다(묶음은 보장되지 않음). 한 이벤트를 읽다 터지면 그 이벤트만 건너뛴다(예전엔 요청 전체를 버렸다).

### 소비처가 알아야 할 것

- `inboundQuarantine` 를 등록하지 않으면 실패는 1.15.0 처럼 500 → 재전송이다(이벤트별 계속 처리 · Instagram 묶음 처리는 등록과 무관하게 바뀐다).
- **Instagram 을 받는 호스트는 등록을 권한다.** 독이 든 이벤트 하나가 1시간 동안 500 을 내면 Meta 가 그 계정의 웹훅 구독을 해제한다. 1.11.0 부터 Instagram 처리 실패가 500 이다(MD 운영 12-10 ~ 12-11 실패 로그 0건 — 아직 일어나지 않았다).
- 호스트 저장소: `source` + `externalId` 로 덮어쓴다(재전송이 처리 중인 요청과 겹치면 두 번 올 수 있다). `payload` 에 고객 원문이 있다.
- 알람: 로그 메트릭 필터를 `inbound_event_quarantined` 에 건다.
- Instagram 묶음을 이제 전부 처리하므로 그런 요청의 응답은 이벤트 수만큼 늦어진다.

## [1.15.0] - 2026-12-11

### Added

- 템플릿 웹훅 훅 `onTemplateEvent(event)` — WhatsApp Cloud API 의 템플릿 상태(`message_template_status_update`) · 카테고리(`template_category_update`) · 품질(`message_template_quality_update`) 웹훅을 `TemplateHookEvent`(`type: 'status' | 'category' | 'quality'`)로 받는다. 템플릿 상태 폴링을 웹훅으로 바꾸는 자리다. 같은 콜백 `/webhooks/whatsapp-cloud` 로 오고, 서명은 기존대로 패키지가 검증한다. (AXRND-188)
  - 상태는 `createTemplateManager` 와 같은 어휘(`approved` · `pending` · `rejected` · `paused` · `disabled` · `deleted`)로 접고 원문은 `providerStatus` 에 둔다. 상태가 아니라 사건인 값(`FLAGGED` · `REINSTATED` · `LOCKED` · `LIMIT_EXCEEDED` · `ARCHIVED` · `UNARCHIVED`)과 모르는 값은 `unknown` 이다.
  - 카테고리는 Meta 가 두 번 보낸다: 재분류 예고(`phase: 'impending'` — 지금 값 `category`, 바뀔 값 `upcomingCategory` · `upcomingAt`)와 확정(`phase: 'changed'` — `previousCategory` → `category`). Meta 원문은 예고 때 지금 값을 `new_category`, 바뀔 값을 `correct_category` 에 싣는다 — 이름이 반대로 읽혀서 풀어 둔다.
  - `messagingAccountId`(`entry[].id`)를 싣는다. 앱에 구독된 모든 메시징 계정의 이벤트가 같은 URL 로 오므로 호스트는 이 값으로 병원을 정한다.
  - `templateId` 는 문자열. Meta 는 JSON 숫자로 보내므로 안전 정수(2^53)를 넘으면 `null`(경고 로그) — 자릿수가 깨진 id 로 다른 템플릿을 가리키지 않는다.
  - 훅이 실패하면 웹훅을 500 으로 끝내 Meta 재전송을 탄다(같은 요청의 메시지는 메시지 id 로 건너뛴다). 훅이 없으면 경고 로그만 남기고 200.
- `TEMPLATE_WEBHOOK_FIELDS` · `TemplateHookEvent` · `TemplateStatusHookEvent` · `TemplateCategoryHookEvent` · `TemplateQualityHookEvent` export.

### Changed

- Cloud 템플릿 상태 → 패키지 어휘 표를 `createTemplateManager` 와 템플릿 웹훅이 같이 쓴다(동작 변화 없음).

### 소비처가 알아야 할 것

- 훅을 등록하지 않고 앱 구독에도 템플릿 field 를 켜지 않으면 동작은 1.14.0 과 같다.
- 모양은 Meta 웹훅 참조 문서(12-11 원문)의 예시를 따랐다. 실수신 payload 대조는 호스트 연결(AXRND-190) 때 한다.
- 웹훅은 늦거나 순서가 바뀌어 올 수 있다(문서). 지금 상태로 판단해야 하는 일은 `getReviewStatus` 로 다시 읽는다.

## [1.14.0] - 2026-12-10

### Added

- 템플릿 관리 포트 `createTemplateManager(account)` — 템플릿 목록 · 단건 · 생성 · 심사 제출 · 심사 상태 · 삭제를 Twilio Content API 와 WhatsApp Cloud API 한 모양(`TemplateManager`)으로. 3사 서버에 따로 있던 Twilio 템플릿 코드(MD · MW `wa-template.service` · 패키지 `TwilioContentClient`)를 여기로 모으는 첫 단계다. (AXRND-188)
  - 자격증명은 호스트가 골라 넘긴다 — 병원 설정이 없을 때 글로벌로 폴백할지(MD) 409 로 거부할지(MW-183)는 호스트 정책으로 남는다.
  - Twilio 쪽은 MW 사본을 옮겼다: snake_case 이름(MD-794) · 이름 없는 콘텐츠는 빈 문자열(MW-182) · 심사 정보는 whatsapp 객체에서(MW-184) · 최신순 목록과 400 폴백(MW-269) · 헤더 이미지 `twilio/media`와 심사 자동 제출(MW-203). 심사 이름은 `toMetaTemplateName` 으로 바꿔 보낸다.
  - Cloud 쪽은 생성이 곧 심사 제출이라 `category` 가 필수이고 `submitForReview` 는 지금 상태만 돌려준다. 본문 변수마다 예시 값이 있어야 한다(`body_text`). 분류 자동 변경(`allow_category_change`)은 기본으로 보내지 않는다.
  - Cloud 헤더 이미지: 호스트가 준 https URL 을 내려받아(jpeg · png, 5MB, 리다이렉트 금지) Resumable Upload API(`/{appId}/uploads`)로 올리고 handle 을 헤더 예시로 싣는다. Cloud 계정에 `appId` 가 있어야 한다. URL 신뢰 판정은 호스트 몫이다(MW `isTrustedMediaUrl`).
  - Cloud 의 단건 · 상태 · 삭제는 그 메시징 계정의 목록에서 찾는다. 시스템 사용자 토큰 하나가 여러 병원 메시징 계정에 닿아서, id 로 바로 읽으면 다른 병원 템플릿도 읽히고 지워진다. 삭제는 이름 + `hsm_id`(이름만 보내면 같은 이름의 다른 언어까지 지워진다).
  - 오류: 조회 실패는 빈 배열이 아니라 예외. 자격증명 거부는 `TemplateCredentialError`(호스트는 409), 공급사 오류는 `TemplateProviderError`(Meta 의 `error_user_msg` 를 싣는다), 보내기 전에 거른 입력은 `TemplateInputError`(400). 우리 코드 버그(TypeError)는 바꾸지 않고 그대로 던진다.
- `ApprovalStatus` 에 `disabled` · `deleted` · `unknown`. Twilio `received` 는 `submitted`, Cloud `IN_APPEAL` 은 `pending`, `PENDING_DELETION` 은 `deleted` 로 읽고 원래 값은 `TemplateReview.providerStatus` 에 남긴다.
- `WhatsAppCloudConfig.appId` — 템플릿 헤더 이미지 업로드용(앱 단위).
- `callGraph` 가 `DELETE` · 바이트 본문(`rawBody`) · 추가 헤더 · `OAuth` 인증 표기를 받는다(기존 호출은 그대로).

### Fixed

- `TwilioContentClient` 의 `listAll` · `listApproved` 검색이 이름 없는 콘텐츠(friendlyName null)가 섞이면 `toLowerCase` 로 터지던 것 — 이름을 빈 문자열로 좁힌다(MW-182 를 MV 경로에도).

### 소비처가 알아야 할 것

- `TwilioContentClient` 의 공개 동작(전체 조회 · 이름+본문 검색 · 심사 상태 기본값 `draft`)은 그대로다. MV 가 이 버전을 받아도 바뀌는 것은 위 Fixed 하나다. 새 코드는 `createTemplateManager` 를 쓴다.
- MW 가 포트로 옮기면 심사 상태 값이 Twilio 원문(`received`)에서 패키지 어휘(`submitted`)로 바뀐다 — 화면 배지는 `review.status` 로, 원문이 필요하면 `providerStatus` 로 본다. 단건 심사 상태의 그 밖의 Twilio 오류는 `unknown` 으로 접히지 않고 예외로 온다(호스트가 "확인 불가"로 접는다).
- Cloud 실호출(12-10, MyVenus Test 메시징 계정): 메시징 계정 id 로 이미지 헤더 템플릿 생성 → 상태 → 삭제 → 재조회 없음까지 됐다. ★**삭제는 토큰의 시스템 사용자가 그 메시징 계정에 Full access(`MANAGE`)로 배정돼 있어야 한다** — 관리자 시스템 사용자라도 배정이 없으면 생성은 되고 삭제만 400 code 100("Need permission on either WhatsApp Business Account or owner/shared business")이다. 호스트를 Cloud 로 붙이기 전에 병원 메시징 계정마다 배정(`GET /{메시징 계정}/assigned_users?business=…`)을 확인한다.

## [1.13.0] - 2026-12-10

### Added

- `createTwilioMigratedTemplateResolver(options)` — Twilio 에서 옮겨 온(`migrate_message_templates`) 템플릿용 `whatsappCloudTemplateResolver`. 호스트는 ContentSid 를 그대로 넘기고, 패키지가 그 채널의 Twilio Content 정의(`/v2/ContentAndApprovals`)와 Cloud 메시징 계정 템플릿 목록(`/{messagingAccountId}/message_templates`)을 읽어 바꾼다. 서비스 DB 대응표는 두지 않는다. (AXRND-188)
  - 찾는 법: Twilio 는 Meta 에 `<심사 이름>_<ContentSid 소문자>` 로 등록한다(12-10 MW 계정 실측 67/67 — 문서에는 없다). 이름 꼬리의 ContentSid 로 찾고, 꼬리가 없을 때만 심사 이름 + 언어가 정확히 같은 것 하나를 쓴다(같은 심사 이름이 실측 28쌍).
  - 인자: Twilio 가 변수 번호를 다시 매기므로 Meta 본문 인자는 Twilio 본문에 변수가 **나온 순서**로, URL 버튼 변수는 그 버튼 인자로 싣는다(실측 67/67 · 31/31). 헤더 미디어 `link` · 헤더 텍스트 · 빠른 답장 `payload`(Twilio 버튼 id) · 코드 복사 버튼도 만든다.
  - 만든 인자가 Meta 템플릿 구조(본문 · 헤더 인자 수, 헤더 형식, 버튼 변수)와 맞지 않으면 `null` + `onMiss`(ContentSid · 템플릿 이름 · 사유만, 변수 값은 싣지 않는다) — 보내지 않는다. 목록을 읽지 못하면 예외(대응 없음과 구분), 읽어 둔 목록이 있으면 묵은 목록으로 계속한다.
  - 목록 캐시: 계정마다 10분(`cacheTtlMs`), 캐시에 없는 ContentSid · 템플릿은 캐시가 1분(`missRefreshMs`) 넘게 묵었으면 한 번 더 읽는다. 동시에 와도 한 번만 읽는다.
- `findCloudTemplateForContent` · `buildCloudTemplateFromTwilioContent` — 위 resolver 의 몸통(외부 호출 없음). 옮긴 계정 전체를 미리 대조하는 데 쓴다.

### 소비처가 알아야 할 것

- 1.11.0 의 `WhatsAppCloudTemplate.components` 를 생략했을 때의 기본값(변수를 번호순으로 본문에)은 Twilio 에서 옮겨 온 템플릿 중 버튼 변수 · 반복 변수가 있는 것에서 틀린다(MW 실측 31/67). 직접 resolver 를 짰다면 이 헬퍼로 바꾼다.
- 채널 자격증명에 `whatsappCloud.messagingAccountId`(템플릿을 옮겨 받은 우리 메시징 계정)가 있어야 한다.
- 미디어 · 카드 · 빠른 답장 템플릿과 MD · MV 계정의 이름 규칙은 미측정이다(Meta 쪽을 읽을 토큰이 없었다) — 옮긴 직후 계정 전체를 대조한다.

## [1.12.0] - 2026-12-10

### Added

- 수신 · 상태 이벤트 훅 `onInboundMessage` · `onMessageStatus` — Twilio · Cloud API 두 경로에서 같은 모양(`InboundMessageHookEvent` · `MessageStatusHookEvent`)으로 부른다. 수신거부 키워드 · 상태 실패 감지처럼 `webhooks/twilio` 라우트 미들웨어에만 붙어 있던 처리를 Cloud 수신에도 붙이는 자리다. (AXRND-501)
  - 수신 훅은 그 번호의 공급사 경로로 와서 **저장된 뒤**에, 상태 훅은 상태를 반영한 뒤에 부른다(역행이라 건너뛴 상태 · 발신 메시지는 부르지 않는다).
  - 실패하면 Cloud API · Instagram 은 웹훅을 500 으로 끝내 재전송을 타고, 다시 온 메시지는 저장을 건너뛰고 훅만 다시 부른다(`isRetry: true`). 판정은 메시지 metadata 의 `omnichannelInboundHook`(`pending` → `done`, `INBOUND_HOOK_METADATA_KEY`) — `IMessageRepository.updateMetadata` 가 있어야 한다. Twilio 경로는 실패를 로그로만 남긴다. 실패 로그에 싣는 호스트 오류 메시지는 6자리 이상 숫자열을 끝 4자리만 남기고 가린다(`redactDigits`) — 컨트롤러의 처리 실패 로그(`Failed to process WhatsApp Cloud webhook` · `Failed to process Meta webhook`, stack 포함)도 같다.

### 소비처가 알아야 할 것

- 훅을 등록하지 않으면 동작은 1.11.0 과 같다(metadata 에 아무것도 더하지 않는다).
- 훅을 등록하면 수신 메시지 metadata 에 `omnichannelInboundHook` 키가 생기고, 웹훅 응답이 훅을 기다린다. 훅은 같은 메시지로 두 번 이상 불릴 수 있다 — 멱등이어야 한다.
- 옮기는 동안은 Twilio 미들웨어를 남겨 두고 `whatsappProvider` 가 `meta_cloud` 인 번호만 건너뛰게 하고, 훅은 `provider === 'meta_cloud'` 만 처리한다(README 「수신 · 상태 이벤트 훅」).

## [1.11.0] - 2026-12-10

### Added

- WhatsApp Cloud API(Meta 직결) 수신 · 발송 — `WhatsAppCloudAdapter`, `GET · POST /webhooks/whatsapp-cloud`. Twilio 와 같은 `whatsapp` 채널을 맡고, 채널마다 `whatsappProvider: 'twilio' | 'meta_cloud'` 로 고른다(없으면 `twilio`). (AXRND-188)
  - 수신: 텍스트 · 미디어 · 위치 · 연락처 · 템플릿 버튼 · 인터랙티브 응답 · 반응 · Click-to-WhatsApp referral. 대화 · 연락처 · 비즈니스 번호를 Twilio 와 같은 `whatsapp:+<숫자>` 로 만들어, 번호를 전환해도 기존 대화가 이어진다. metadata 키(`buttonPayload` · `buttonText` · `referral` · `contactName` · `contactPhone`)도 Twilio 경로와 같다.
  - 발송: 텍스트(링크면 미리보기 켬) · 이미지 · 파일(`link`) · 템플릿. 템플릿 변수는 **번호 순서**로 넣는다(문자열 정렬이면 `10` 이 `2` 앞에 선다).
  - 서명(`X-Hub-Signature-256`)을 패키지 안에서 검증한다(fail-closed). 앱 시크릿 · rawBody 가 없으면 500, 서명이 없거나 틀리면 401, 처리 실패는 500(Meta 가 다시 보낸다). 실패 응답은 예외를 던지지 않고 상태 코드로만 돌려준다 — 호스트 전역 예외 필터가 요청 body(고객 번호 · 메시지)를 오류 알림에 싣지 않게 한다. 실패는 패키지 ERROR · WARN 로그로 남는다.
  - 병행 기간 중복 막기: 라우팅이 꺼진 번호는 Twilio 와 Cloud API 가 같은 수신을 둘 다 받는다. 그 번호의 `whatsappProvider` 경로로 온 수신만 저장한다. Twilio 경로도 같은 규칙을 탄다. Cloud 수신 중 채널 조회(`webhookChannelResolver`)가 예외를 던지면 500 으로 돌려 Meta 가 다시 보내게 한다(건너뛰고 200 을 주면 메시지가 사라진다).
  - 수신 미디어 다운로드 URL 은 Meta 도메인(`*.fbsbx.com` · `*.facebook.com` · `*.fbcdn.net` · `*.whatsapp.net`)일 때만 토큰을 싣는다. 연락처 공유는 `contactName` · `contactPhone` 만, 위치는 좌표 · 이름 · 주소만 metadata 에 남긴다(카드 원본은 저장하지 않는다).
- 모듈 옵션 `whatsappCloud`(앱 시크릿 · 검증 토큰 · 기본 토큰), `mediaUploader`(id 로 온 수신 미디어를 패키지가 내려받아 넘기면 호스트가 올린다 — 내려받을 토큰은 `webhookChannelResolver` 결과 → `channelCredentialsResolver` 결과 → 모듈 기본값 순으로 찾는다), `whatsappCloudTemplateResolver`(ContentSid → Cloud 템플릿).
- `ResolvedChannelConfig` · `channelCredentialsResolver` 결과 · `AdapterCredentialsOverride` 에 `whatsappProvider` · `whatsappCloud`.
- `classifyWhatsAppError(code)` · `shouldPauseBulkSend(category)` — Twilio · Cloud API 오류 코드를 같은 분류로. `SendMessageResult.errorCode`(Twilio 템플릿 · Messaging API 실패, Cloud API 실패에 실린다).
- `IMessageRepository.updateChannelMessageId?(messageId, channelMessageId)` (선택).
- `encodeCloudTemplateId` · `parseCloudTemplateId` · `WhatsAppCloudTemplate` export. Graph 호출 · 웹훅 파서 · 서명 · 발송 몸통 · 미디어는 Nest 에 기대지 않는 `src/providers/whatsapp-cloud/` 에 두되 패키지 루트로 내보내지 않는다(내부 구현 — 나중에 떼어 낼 수 있게 경계만 뒀다).

### Changed

- `POST /webhooks/meta`(Instagram): 저장을 마친 뒤 200 을 주고, 실패는 500 으로 돌려 Meta 가 다시 보내게 한다. 예전에는 먼저 200 을 줘서 저장이 실패한 메시지가 그대로 사라졌다. 500 은 예외가 아니라 상태 코드로 돌려준다 — 호스트 전역 예외 필터의 5xx 알림이 요청 body(Instagram DM 원문)를 Slack 등에 싣고 재전송마다 반복하지 않게 한다(실패는 `Failed to process Meta webhook` ERROR 로그로 남는다). 이미 저장된 메시지는 메시지 id 로 건너뛰므로 재전송은 안전하다. (DEV-236 의 실패 처리는 그대로 — rejection 이 새지 않는다.) 첫 메시지의 Instagram 프로필 조회가 이 응답 경로 위에 있어, 조회마다 5초 상한을 걸었다(두 번까지 — 응답은 최대 약 10초 늦어진다).
- 상태 콜백이 앞선 상태를 덮지 않는다: 늦게 온 `delivered` 가 `read` 를, `failed` 가 `read` 를, `sent` 가 `failed` 를 덮지 않는다. 같은 상태 반복과 `failed` 뒤의 `delivered` · `read` 는 받는다. 조회를 갱신 앞으로 옮겼을 뿐 쿼리 수는 그대로다.
- 반응: WhatsApp 대화는 한 사람의 새 반응이 앞의 반응을 바꾼다(WhatsApp 은 한 사람에 하나). 이모지 없이 온 반응 지우기(Cloud API 등)는 그 사람의 반응을 지운다 — Instagram 도 같다(예전엔 이모지 없이 온 지우기가 아무것도 지우지 못했다). Instagram 은 여러 반응을 쌓는 것은 그대로.
- 반응 소켓 이벤트(`message:reaction`)가 저장과 같아지게: 바뀌거나 지워진 이모지는 각각 `unreact` 로, 새로 더한 이모지만 `react` 로 보낸다. 같은 반응이 다시 오면(재전송) 저장 · 이벤트 모두 하지 않는다. 이모지가 빈 `unreact` 이벤트는 보내지 않는다. 이벤트 모양 `{messageId, emoji, action, reactedBy}` 는 그대로다.
- `/webhooks/meta` 로 `whatsapp_business_account` 웹훅이 오면 처리하지 않고 경로를 바꾸라는 경고를 남긴다.

### Fixed

- 실패 뒤 재전송으로 늦게 온 메시지가 대화의 최신 시각 · 미리보기 · 마지막 수신 시각(`lastMessageAt` · `lastMessagePreview` · `lastInboundAt`)을 과거로 되돌리던 것. 더 새로울 때만 바꾼다(안 읽음 수는 그대로 더한다). Cloud API · Instagram 의 timestamp 는 고객이 보낸 시각이라 순서가 뒤바뀔 수 있다.
- 상태 콜백 앞의 메시지 조회가 실패하면 갱신까지 건너뛰던 것 — 조회 실패는 경고만 남기고 갱신한다(역행 판정 · 화면 알림만 빠진다).
- 재발송(`resendMessage`)이 새 메시지 id 를 저장하지 않아, 재발송한 메시지의 이후 상태 콜백(전달 · 실패)이 어느 행에도 닿지 않던 것. 저장소가 `updateChannelMessageId` 를 구현하면 새 id 로 옮기고 그 id 로 상태를 갱신한다. 구현하지 않으면 지금처럼 동작하고 경고를 남긴다.
- Twilio Messaging API 실패의 `errorCode` 자리에 HTTP status(400 · 429)가 들어가지 않게 한다 — 공급사 코드만 싣는다.
- 로그에 고객 정보가 남던 것: 번호 · Instagram 사용자 id 는 끝 4자리만(`maskIdentifier`, 프로필 조회 실패 로그 포함), 템플릿 실패 로그는 변수 값 대신 키만, 알 수 없는 Twilio 웹훅은 본문 대신 키 이름만, 대화 이름 채움 · Instagram username 로그는 이름을 빼고 대화 id 만 남긴다.

### 소비처가 알아야 할 것

- **Instagram 웹훅 응답이 저장 뒤로 늦어지고, DB 장애 같은 지속 오류에는 500 을 준다.** Meta 는 다시 보내지만, 실패가 오래 이어지면 Meta 가 웹훅을 비활성화할 수 있다(문서상 기준 미확인). 500 이 이어지면 ERROR 로그 `Failed to process Meta webhook` 로 보인다.
- Cloud API 를 켜려면(채널에 `whatsappProvider: 'meta_cloud'`): rawBody 원본 `Buffer` 보존(MD · MW 는 `rawBody: true` 로 이미 됨, MV 는 `RAW_BODY_JSON_URL_PREFIXES` 에 경로 추가 필요) · 인증 미들웨어 허용 목록(MV `PUBLIC_WEBHOOK_PATHS`) · `whatsappCloud.appSecret` · `webhookVerifyToken` · `mediaUploader` · `whatsappCloudTemplateResolver`. README 「WhatsApp (Cloud API)」 체크리스트.
- 템플릿 quick-reply 버튼으로 분기하는 소비처(MV-497 등): Cloud API 는 발송 때 버튼 payload 를 싣지 않으면 탭 웹훅의 payload 에 버튼 문구를 넣는다. `whatsappCloudTemplateResolver` 가 `components` 에 `quick_reply` payload 를 넣어 돌려줘야 `buttonPayload` 분기가 유지된다.
- Cloud API 번호는 `syncMessages` 가 아무것도 가져오지 않는다(목록 조회 API 가 없다). 수신 기록은 웹훅이 유일한 원천이다.
- `from`(전화번호) 없이 오는 메시지(사용자 이름 BSUID 전용 고객)는 아직 저장하지 않고 건너뛴다. 모양을 실측한 뒤 다룬다.
- `messaging_account_id` 는 `whatsappCloud.messagingAccountId` 를 설정했을 때만 싣는다. 실번호 왕복(P2)에서 필요 여부를 확인한다.
- **호스트가 `webhooks/twilio` 라우트에 붙인 미들웨어는 Cloud 수신을 타지 않는다.** 수신거부 키워드(STOP · START), 통화 동의 응답, 상태 실패 감지 · 알림, 상태 콜백 동시성 제한처럼 Twilio 폼 body 를 읽는 처리는 `/webhooks/whatsapp-cloud` 에 없다. 번호를 `meta_cloud` 로 돌리기 전에 Cloud 수신에도 같은 처리를 붙인다 — 붙이지 않으면 그 번호의 STOP 이 수신거부로 반영되지 않는다.
- 전환 순서: 두 resolver 결과에 `whatsappProvider: 'meta_cloud'` 를 넣는다 → 호스트 resolver 캐시가 모든 인스턴스에서 만료되기를 기다린다 → 그다음 번호의 수신 라우팅을 Cloud API 로 옮긴다. 경로가 설정과 다른 수신은 200 으로 버려지므로(병행 중복 막기), 캐시가 옛 값을 들고 있는 동안 옮기면 그 사이 수신이 사라진다.
- Cloud API 오류 코드(13xxxx)가 Twilio 코드와 같은 `errorCode` 칸에 실린다. Twilio 코드표만 아는 호스트 로직(실패 사유 표시 · 대량 발송 일시정지)은 `classifyWhatsAppError` · `shouldPauseBulkSend` 로 바꾼다.
- `updateChannelMessageId` 를 구현할 때는, 이 메시지 id 를 사본으로 들고 FK 없이 맞춰 보는 호스트 표(발송 이력 · 대량 발송 수신자 · 알림 기록 등)도 같은 트랜잭션에서 옮긴다. 메시지 행만 바꾸면 그 표는 재발송한 메시지를 찾지 못한다.
- 이미 `meta_cloud` 로 설정했는데 `WhatsAppCloudAdapter` 가 주입되지 않으면 발송은 Twilio 로 떨어지지 않고 BadRequest 로 거부한다.
- `whatsappProvider` 는 `webhookChannelResolver` 결과(수신 거르기)와 `channelCredentialsResolver` 결과(발송 어댑터 선택) 양쪽에 **같은 값**으로 채운다. 어긋나면 반쪽 전환이 된다.
- `mediaUploader` 는 저장소 키를 `channelMessageId` 로 정한다. Meta 재전송이 처리 중인 요청과 겹치면 같은 미디어가 두 번 올라올 수 있는데, 같은 키에 덮어쓰면 참조 없는 객체가 쌓이지 않는다. `fileName` 은 고객이 정한 값을 경로 구분자 · 제어문자를 빼고 200자까지 넘긴다.
- 알려진 한계(이번 변경 전부터): 같은 신규 고객의 요청 두 개가 동시에 오면 대화 생성이 겹칠 수 있다(대화 create 에 23505 처리가 없다). 상태 역행 가드는 읽고-쓰기 사이의 동시 콜백은 막지 못한다. 반응은 metadata 를 통째로 다시 쓴다. 메시지 저장 뒤 단계(대화 갱신 · 신규 대화 콜백)가 실패해 재전송되면 메시지가 이미 있어 그 단계는 복구되지 않는다. Cloud 수신 미디어는 저장 전에 받고 올린다(다운로드 최대 약 30초 + 업로드). 큰 영상이면 웹훅 응답이 그만큼 늦어지고, Meta 의 응답 시한(미측정)을 넘기면 같은 payload 가 다시 온다 — 메시지는 id 로 건너뛰지만 미디어 다운로드는 반복된다.

## [1.10.5] - 2026-12-09

### Fixed

- `POST /webhooks/meta`: 처리 실패가 unhandled rejection 으로 새어 소비 서비스 프로세스가 종료되던 것. `handleMeta` 는 여전히 처리를 기다리지 않고 바로 200 을 주지만, 실패는 잡아 ERROR 로그로 남긴다. 12-09 myderma prod 가 Instagram echo 중복 저장 오류 하나로 약 2분 503 이었다. (DEV-236)
- 웹훅 메시지 저장(`handleMessageEvent`)이 `channelMessageId` unique 위반(23505)으로 실패하고 같은 메시지가 이미 저장돼 있으면 건너뛴다. 직원 답장 저장과 그 Instagram echo 웹훅이 겹쳐 둘 다 사전 확인을 통과한 경우다. (DEV-236)
- 발송 경로(`sendMessage`)도 같다: 보낸 뒤 저장이 23505 로 실패하고 같은 메시지가 이미 저장돼 있으면 발송 실패 대신 그 메시지를 돌려준다. 메시지는 이미 나갔으므로 실패로 돌려주면 직원이 다시 보낸다. (DEV-236)

### 소비처가 알아야 할 것

- 23505 인데 다시 조회해도 메시지가 없으면, 그리고 다른 저장 오류는 지금처럼 그대로 올린다.
- 발송 경로에서 echo 가 먼저 저장한 행을 돌려받으면 그 행의 `senderUserId` 는 비어 있다(echo 는 보낸 직원을 모른다).

## [1.10.4] - 2026-11-06

### Fixed

- WhatsApp: `ReferralNumMedia` 만 있는 웹훅(광고가 아닌 메시지에도 `'0'` 으로 온다)은 referral 을 만들지 않는다. 광고 referral 에는 `numMedia` 를 그대로 둔다. (MD-775)
- 인바운드 referral 을 대화로 옮기는 규칙: 대화 referral 이 비어 있거나 `{ numMedia }` 뿐이면 채운다. 광고가 아닌 referral(게시물·wa.me 링크)은 뒤에 온 광고 referral 로 바꾼다. 광고 referral 끼리는 계속 첫 유입을 유지한다. 채널을 가리지 않는다 — Instagram 의 ig.me 링크(`SHORTLINK`) referral 도 뒤의 IG 광고로 바뀐다. (MD-775)

### 소비처가 알아야 할 것

- 대화 referral 의 뜻이 「첫 referral 인바운드(≈ 첫 메시지)」에서 「첫 광고 클릭(없으면 첫 비광고 referral)」로 바뀐다. 대화를 시작한 지 며칠 뒤에 광고를 누른 대화도 광고 referral 을 갖게 된다. 그래서 첫 메시지 시각으로 주를 정하고 대화 referral 로 광고 여부를 가르는 집계는, 지난 주를 다시 계산하면 값이 달라진다.
- 교체는 기존 대화의 나중 인바운드에서 `conversationRepository.update` 로 일어난다. 새 대화 이벤트(`onNewInboundConversation`)는 다시 발생하지 않는다.

### Added

- `isAdReferral(referral)` · `shouldReplaceConversationReferral(existing, incoming)` export. 광고 판정은 `ctwaClid` · `sourceId` 중 하나가 있거나 `sourceType` 이 `ad`/`ads` 인 것이다. 소비 서비스가 직접 쓰는 랜딩 referral(`sourceType: 'landing'` + `sourceId`)도 광고로 보고 보호한다.

## [1.9.0] - 2026-06-02

### Added

- `OmnichannelGateway.emitNewMessage` socket payload now includes `senderUserId`, so subscribers can distinguish sender identity (e.g., AI bot vs human staff) without a follow-up REST fetch.

## [1.0.0] - 2025-02-02

### 🚨 BREAKING CHANGES

- **Removed all TypeORM entities** - The module no longer provides entities
- **Repository injection required** - You must implement and inject your own repositories
- Removed `OmnichannelEntities` export
- Removed `@nestjs/typeorm` and `typeorm` from peer dependencies

### ✨ Added

- **Entity interfaces**: `IConversation`, `IMessage`, `IQuickReply`, `IContactChannel`
- **Repository interfaces**: `IConversationRepository`, `IMessageRepository`, `IQuickReplyRepository`, `IContactChannelRepository`
- **Type helpers**: `CreateConversationData`, `UpdateConversationData`, `CreateMessageData`, `UpdateMessageData`
- **`PaginatedResult<T>`** generic type for pagination
- **Repository injection tokens**: `CONVERSATION_REPOSITORY`, `MESSAGE_REPOSITORY`, `QUICK_REPLY_REPOSITORY`, `CONTACT_CHANNEL_REPOSITORY`
- **`extraProviders`** option in `forRootAsync()` for repository registration

### 🔄 Changed

- Services now use injected repositories instead of TypeORM repositories
- Module configuration requires `repositories` option with repository implementations
- `forRoot()` now requires `repositories` option (throws error if missing)

### 📦 Migration Guide

```typescript
// Before (v0.x)
import { OmnichannelModule, OmnichannelEntities } from '@myvenus-summits/omnichannel';

TypeOrmModule.forRoot({
  entities: [...OmnichannelEntities],
});

OmnichannelModule.forRootAsync({
  useFactory: (config) => ({
    twilio: { ... },
  }),
});

// After (v1.0)
import { 
  OmnichannelModule,
  IConversationRepository,
  IMessageRepository,
  IQuickReplyRepository,
} from '@myvenus-summits/omnichannel';

// 1. Define your own entities implementing the interfaces
// 2. Implement your own repositories

OmnichannelModule.forRootAsync({
  extraProviders: [
    YourConversationRepository,
    YourMessageRepository,
    YourQuickReplyRepository,
  ],
  useFactory: (config, convRepo, msgRepo, qrRepo) => ({
    repositories: {
      conversationRepository: convRepo,
      messageRepository: msgRepo,
      quickReplyRepository: qrRepo,
    },
    twilio: { ... },
  }),
  inject: [ConfigService, YourConversationRepository, YourMessageRepository, YourQuickReplyRepository],
});
```

## [0.3.1] - Previous release

- Last version with bundled TypeORM entities
