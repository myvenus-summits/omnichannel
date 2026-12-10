"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.assertCreateInput = assertCreateInput;
const types_1 = require("./types");
/** 공급사에 보내기 전 공통 입력 검사. 걸리면 `TemplateInputError`(호스트는 400). */
function assertCreateInput(input, provider) {
    for (const key of ['name', 'language', 'body']) {
        if (!(typeof input[key] === 'string' ? input[key] : '').trim()) {
            throw new types_1.TemplateInputError(`템플릿 ${key} 가 비어 있습니다`, provider);
        }
    }
    if (input.headerImageUrl !== undefined) {
        let parsed = null;
        try {
            parsed = new URL(input.headerImageUrl);
        }
        catch {
            parsed = null;
        }
        if (!parsed || parsed.protocol !== 'https:') {
            throw new types_1.TemplateInputError('헤더 이미지는 https 주소여야 합니다', provider);
        }
    }
}
//# sourceMappingURL=create-input.js.map