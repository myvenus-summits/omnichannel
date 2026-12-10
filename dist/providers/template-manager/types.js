"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.TemplateInputError = exports.TemplateProviderError = exports.TemplateCredentialError = exports.TemplateManagerError = void 0;
/** 이 포트가 던지는 오류의 공통 부모. */
class TemplateManagerError extends Error {
    provider;
    constructor(message, provider) {
        super(message);
        this.provider = provider;
        this.name = new.target.name;
    }
}
exports.TemplateManagerError = TemplateManagerError;
/**
 * 공급사가 자격증명을 거부했다(Twilio 401 · 20003 / Graph 190 · 401). 채널 설정을 고쳐야 하는 상태라
 * "확인 불가"로 삼키지 않는다 — 호스트는 409 로 올린다(MW-208 · MW-214).
 */
class TemplateCredentialError extends TemplateManagerError {
}
exports.TemplateCredentialError = TemplateCredentialError;
/** 공급사 오류(자격증명 거부 · 없음 제외). `message` 는 공급사가 준 사유라 화면에 보여도 된다. */
class TemplateProviderError extends TemplateManagerError {
    httpStatus;
    code;
    constructor(message, provider, httpStatus, code) {
        super(message, provider);
        this.httpStatus = httpStatus;
        this.code = code;
    }
}
exports.TemplateProviderError = TemplateProviderError;
/** 공급사에 보내기 전에 우리가 거른 입력(이미지 형식 · 크기, 예시 누락, 분류 누락 …). 호스트는 400 으로 올린다. */
class TemplateInputError extends TemplateManagerError {
}
exports.TemplateInputError = TemplateInputError;
//# sourceMappingURL=types.js.map