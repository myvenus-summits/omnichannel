import { WhatsAppCloudTemplateManager } from './cloud-template-manager';
import { TwilioTemplateManager, type TwilioClient } from './twilio-template-manager';
import type { TemplateAccount, TemplateManager } from './types';

export interface CreateTemplateManagerOptions {
  /** Cloud API · 헤더 이미지 내려받기에 쓴다. 테스트 대역 자리. */
  fetchImpl?: typeof fetch;
  /** Twilio SDK 클라이언트. 없으면 계정으로 만든다. */
  twilioClient?: TwilioClient;
  /** Cloud 이름이 한글뿐일 때 붙일 꼬리의 시각. */
  now?: () => number;
  /** Cloud 헤더 이미지 상한(바이트). @default 5MB */
  maxImageBytes?: number;
}

/**
 * 고른 자격증명 하나에 묶인 템플릿 관리자를 만든다. 어느 병원 자격증명을 쓸지 · 없을 때의 정책은 호스트가 정한다.
 *
 * ```ts
 * const templates = createTemplateManager({ provider: 'twilio', accountSid, authToken });
 * const { template, review } = await templates.create({ name, language: 'en', body, category: 'UTILITY' });
 * ```
 */
export function createTemplateManager(
  account: TemplateAccount,
  options: CreateTemplateManagerOptions = {},
): TemplateManager {
  if (account.provider === 'twilio') {
    return new TwilioTemplateManager(account, { client: options.twilioClient });
  }
  return new WhatsAppCloudTemplateManager(account, {
    fetchImpl: options.fetchImpl,
    now: options.now,
    maxImageBytes: options.maxImageBytes,
  });
}

export * from './types';
export { toMetaTemplateName } from './meta-template-name';
export { TwilioTemplateManager, type TwilioClient } from './twilio-template-manager';
export { WhatsAppCloudTemplateManager } from './cloud-template-manager';
