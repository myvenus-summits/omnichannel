import { TemplateInputError, type CreateTemplateInput, type TemplateProvider } from './types';

/** 공급사에 보내기 전 공통 입력 검사. 걸리면 `TemplateInputError`(호스트는 400). */
export function assertCreateInput(input: CreateTemplateInput, provider: TemplateProvider): void {
  for (const key of ['name', 'language', 'body'] as const) {
    if (!(typeof input[key] === 'string' ? input[key] : '').trim()) {
      throw new TemplateInputError(`템플릿 ${key} 가 비어 있습니다`, provider);
    }
  }
  if (input.headerImageUrl !== undefined) {
    let parsed: URL | null = null;
    try {
      parsed = new URL(input.headerImageUrl);
    } catch {
      parsed = null;
    }
    if (!parsed || parsed.protocol !== 'https:') {
      throw new TemplateInputError('헤더 이미지는 https 주소여야 합니다', provider);
    }
  }
}
