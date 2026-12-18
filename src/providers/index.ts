// 패키지 루트로는 소비처가 쓰는 것만 내보낸다. Graph 호출 · 파서 · 발송 몸통은 내부 구현이다.
// 호스트가 번호 없는 고객(`whatsapp:<BSUID>`)을 가려 번호 칸을 비울 때 쓴다(AXRND-507).
export { isBsuid, bsuidOfAddress } from './whatsapp-cloud/bsuid';
export {
  encodeCloudTemplateId,
  parseCloudTemplateId,
  type WhatsAppCloudTemplate,
  type WhatsAppCloudTemplateComponent,
} from './whatsapp-cloud/send';
export {
  createTwilioMigratedTemplateResolver,
  type TwilioMigratedTemplateResolverOptions,
  type TemplateResolverCredentials,
  type TemplateResolverContext,
} from './whatsapp-cloud/template-resolver';
export {
  buildCloudTemplateFromTwilioContent,
  findCloudTemplateForContent,
  type TwilioContentDefinition,
  type CloudTemplateDefinition,
  type CloudTemplateDefinitionComponent,
  type CloudTemplateMatch,
  type CloudTemplateBuildResult,
} from './whatsapp-cloud/template-mapping';
export {
  cloudDraftFromTwilioTypes,
  cloudDefinitionFromTwilioTypes,
  type CloudTemplateDraft,
  type CloudTemplateDraftResult,
} from './whatsapp-cloud/template-content';
export {
  TEMPLATE_WEBHOOK_FIELDS,
  type TemplateHookEvent,
  type TemplateStatusHookEvent,
  type TemplateCategoryHookEvent,
  type TemplateQualityHookEvent,
} from './whatsapp-cloud/template-events';
export {
  USER_PREFERENCES_FIELD,
  type UserPreferenceHookEvent,
} from './whatsapp-cloud/user-preference-events';
export {
  classifyWhatsAppError,
  shouldPauseBulkSend,
  type WhatsAppErrorCategory,
} from './whatsapp-error-codes';
export {
  createTemplateManager,
  toMetaTemplateName,
  TwilioTemplateManager,
  WhatsAppCloudTemplateManager,
  TemplateManagerError,
  TemplateCredentialError,
  TemplateProviderError,
  TemplateInputError,
  type CreateTemplateManagerOptions,
  type TemplateManager,
  type TemplateProvider,
  type TemplateCategory,
  type TemplateAccount,
  type TwilioTemplateAccount,
  type WhatsAppCloudTemplateAccount,
  type ManagedTemplate,
  type TemplateReview,
  type ListTemplatesOptions,
  type CreateTemplateInput,
  type CreateTemplateResult,
  type CreateTemplateReview,
  type SubmitForReviewInput,
} from './template-manager';
