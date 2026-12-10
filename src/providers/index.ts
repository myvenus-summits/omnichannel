// 패키지 루트로는 소비처가 쓰는 것만 내보낸다. Graph 호출 · 파서 · 발송 몸통은 내부 구현이다.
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
  classifyWhatsAppError,
  shouldPauseBulkSend,
  type WhatsAppErrorCategory,
} from './whatsapp-error-codes';
