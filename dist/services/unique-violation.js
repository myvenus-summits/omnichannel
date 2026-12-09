"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.isUniqueViolation = isUniqueViolation;
/**
 * DB unique 제약 위반(Postgres SQLSTATE 23505)인가.
 *
 * 이 패키지는 저장소를 소비 서비스에서 주입받으므로 ORM 오류 타입에 기대지 않고
 * `code` 만 본다. TypeORM `QueryFailedError` 는 driver 오류의 `code` 를 자기 자신에도
 * 싣지만, 다른 래퍼는 `driverError` 에만 둘 수 있어 둘 다 본다.
 *
 * 왜(DEV-236): 직원이 Instagram DM 에 답장하면 Meta 가 같은 메시지를 echo 웹훅으로
 * 다시 보낸다. 답장 저장과 echo 저장이 겹치면 둘 다 `findByChannelMessageId` 에서
 * "없음" 을 보고 INSERT 해 늦은 쪽이 `channel_message_id` unique 위반을 맞는다.
 */
function isUniqueViolation(error) {
    if (error == null || typeof error !== 'object')
        return false;
    const candidate = error;
    return candidate.code === '23505' || candidate.driverError?.code === '23505';
}
//# sourceMappingURL=unique-violation.js.map