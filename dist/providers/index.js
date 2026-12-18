"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.TemplateInputError = exports.TemplateProviderError = exports.TemplateCredentialError = exports.TemplateManagerError = exports.WhatsAppCloudTemplateManager = exports.TwilioTemplateManager = exports.toMetaTemplateName = exports.createTemplateManager = exports.shouldPauseBulkSend = exports.classifyWhatsAppError = exports.USER_PREFERENCES_FIELD = exports.TEMPLATE_WEBHOOK_FIELDS = exports.cloudDefinitionFromTwilioTypes = exports.cloudDraftFromTwilioTypes = exports.findCloudTemplateForContent = exports.buildCloudTemplateFromTwilioContent = exports.createTwilioMigratedTemplateResolver = exports.parseCloudTemplateId = exports.encodeCloudTemplateId = exports.bsuidOfAddress = exports.isBsuid = void 0;
// 패키지 루트로는 소비처가 쓰는 것만 내보낸다. Graph 호출 · 파서 · 발송 몸통은 내부 구현이다.
// 호스트가 번호 없는 고객(`whatsapp:<BSUID>`)을 가려 번호 칸을 비울 때 쓴다(AXRND-507).
var bsuid_1 = require("./whatsapp-cloud/bsuid");
Object.defineProperty(exports, "isBsuid", { enumerable: true, get: function () { return bsuid_1.isBsuid; } });
Object.defineProperty(exports, "bsuidOfAddress", { enumerable: true, get: function () { return bsuid_1.bsuidOfAddress; } });
var send_1 = require("./whatsapp-cloud/send");
Object.defineProperty(exports, "encodeCloudTemplateId", { enumerable: true, get: function () { return send_1.encodeCloudTemplateId; } });
Object.defineProperty(exports, "parseCloudTemplateId", { enumerable: true, get: function () { return send_1.parseCloudTemplateId; } });
var template_resolver_1 = require("./whatsapp-cloud/template-resolver");
Object.defineProperty(exports, "createTwilioMigratedTemplateResolver", { enumerable: true, get: function () { return template_resolver_1.createTwilioMigratedTemplateResolver; } });
var template_mapping_1 = require("./whatsapp-cloud/template-mapping");
Object.defineProperty(exports, "buildCloudTemplateFromTwilioContent", { enumerable: true, get: function () { return template_mapping_1.buildCloudTemplateFromTwilioContent; } });
Object.defineProperty(exports, "findCloudTemplateForContent", { enumerable: true, get: function () { return template_mapping_1.findCloudTemplateForContent; } });
var template_content_1 = require("./whatsapp-cloud/template-content");
Object.defineProperty(exports, "cloudDraftFromTwilioTypes", { enumerable: true, get: function () { return template_content_1.cloudDraftFromTwilioTypes; } });
Object.defineProperty(exports, "cloudDefinitionFromTwilioTypes", { enumerable: true, get: function () { return template_content_1.cloudDefinitionFromTwilioTypes; } });
var template_events_1 = require("./whatsapp-cloud/template-events");
Object.defineProperty(exports, "TEMPLATE_WEBHOOK_FIELDS", { enumerable: true, get: function () { return template_events_1.TEMPLATE_WEBHOOK_FIELDS; } });
var user_preference_events_1 = require("./whatsapp-cloud/user-preference-events");
Object.defineProperty(exports, "USER_PREFERENCES_FIELD", { enumerable: true, get: function () { return user_preference_events_1.USER_PREFERENCES_FIELD; } });
var whatsapp_error_codes_1 = require("./whatsapp-error-codes");
Object.defineProperty(exports, "classifyWhatsAppError", { enumerable: true, get: function () { return whatsapp_error_codes_1.classifyWhatsAppError; } });
Object.defineProperty(exports, "shouldPauseBulkSend", { enumerable: true, get: function () { return whatsapp_error_codes_1.shouldPauseBulkSend; } });
var template_manager_1 = require("./template-manager");
Object.defineProperty(exports, "createTemplateManager", { enumerable: true, get: function () { return template_manager_1.createTemplateManager; } });
Object.defineProperty(exports, "toMetaTemplateName", { enumerable: true, get: function () { return template_manager_1.toMetaTemplateName; } });
Object.defineProperty(exports, "TwilioTemplateManager", { enumerable: true, get: function () { return template_manager_1.TwilioTemplateManager; } });
Object.defineProperty(exports, "WhatsAppCloudTemplateManager", { enumerable: true, get: function () { return template_manager_1.WhatsAppCloudTemplateManager; } });
Object.defineProperty(exports, "TemplateManagerError", { enumerable: true, get: function () { return template_manager_1.TemplateManagerError; } });
Object.defineProperty(exports, "TemplateCredentialError", { enumerable: true, get: function () { return template_manager_1.TemplateCredentialError; } });
Object.defineProperty(exports, "TemplateProviderError", { enumerable: true, get: function () { return template_manager_1.TemplateProviderError; } });
Object.defineProperty(exports, "TemplateInputError", { enumerable: true, get: function () { return template_manager_1.TemplateInputError; } });
//# sourceMappingURL=index.js.map