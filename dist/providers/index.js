"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.shouldPauseBulkSend = exports.classifyWhatsAppError = exports.findCloudTemplateForContent = exports.buildCloudTemplateFromTwilioContent = exports.createTwilioMigratedTemplateResolver = exports.parseCloudTemplateId = exports.encodeCloudTemplateId = void 0;
// 패키지 루트로는 소비처가 쓰는 것만 내보낸다. Graph 호출 · 파서 · 발송 몸통은 내부 구현이다.
var send_1 = require("./whatsapp-cloud/send");
Object.defineProperty(exports, "encodeCloudTemplateId", { enumerable: true, get: function () { return send_1.encodeCloudTemplateId; } });
Object.defineProperty(exports, "parseCloudTemplateId", { enumerable: true, get: function () { return send_1.parseCloudTemplateId; } });
var template_resolver_1 = require("./whatsapp-cloud/template-resolver");
Object.defineProperty(exports, "createTwilioMigratedTemplateResolver", { enumerable: true, get: function () { return template_resolver_1.createTwilioMigratedTemplateResolver; } });
var template_mapping_1 = require("./whatsapp-cloud/template-mapping");
Object.defineProperty(exports, "buildCloudTemplateFromTwilioContent", { enumerable: true, get: function () { return template_mapping_1.buildCloudTemplateFromTwilioContent; } });
Object.defineProperty(exports, "findCloudTemplateForContent", { enumerable: true, get: function () { return template_mapping_1.findCloudTemplateForContent; } });
var whatsapp_error_codes_1 = require("./whatsapp-error-codes");
Object.defineProperty(exports, "classifyWhatsAppError", { enumerable: true, get: function () { return whatsapp_error_codes_1.classifyWhatsAppError; } });
Object.defineProperty(exports, "shouldPauseBulkSend", { enumerable: true, get: function () { return whatsapp_error_codes_1.shouldPauseBulkSend; } });
//# sourceMappingURL=index.js.map