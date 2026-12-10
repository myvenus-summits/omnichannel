import { type CreateTemplateInput, type TemplateProvider } from './types';
/** 공급사에 보내기 전 공통 입력 검사. 걸리면 `TemplateInputError`(호스트는 400). */
export declare function assertCreateInput(input: CreateTemplateInput, provider: TemplateProvider): void;
//# sourceMappingURL=create-input.d.ts.map