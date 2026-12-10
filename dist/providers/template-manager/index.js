"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __exportStar = (this && this.__exportStar) || function(m, exports) {
    for (var p in m) if (p !== "default" && !Object.prototype.hasOwnProperty.call(exports, p)) __createBinding(exports, m, p);
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.WhatsAppCloudTemplateManager = exports.TwilioTemplateManager = exports.toMetaTemplateName = void 0;
exports.createTemplateManager = createTemplateManager;
const cloud_template_manager_1 = require("./cloud-template-manager");
const twilio_template_manager_1 = require("./twilio-template-manager");
/**
 * 고른 자격증명 하나에 묶인 템플릿 관리자를 만든다. 어느 병원 자격증명을 쓸지 · 없을 때의 정책은 호스트가 정한다.
 *
 * ```ts
 * const templates = createTemplateManager({ provider: 'twilio', accountSid, authToken });
 * const { template, review } = await templates.create({ name, language: 'en', body, category: 'UTILITY' });
 * ```
 */
function createTemplateManager(account, options = {}) {
    if (account.provider === 'twilio') {
        return new twilio_template_manager_1.TwilioTemplateManager(account, { client: options.twilioClient });
    }
    return new cloud_template_manager_1.WhatsAppCloudTemplateManager(account, {
        fetchImpl: options.fetchImpl,
        now: options.now,
        maxImageBytes: options.maxImageBytes,
    });
}
__exportStar(require("./types"), exports);
var meta_template_name_1 = require("./meta-template-name");
Object.defineProperty(exports, "toMetaTemplateName", { enumerable: true, get: function () { return meta_template_name_1.toMetaTemplateName; } });
var twilio_template_manager_2 = require("./twilio-template-manager");
Object.defineProperty(exports, "TwilioTemplateManager", { enumerable: true, get: function () { return twilio_template_manager_2.TwilioTemplateManager; } });
var cloud_template_manager_2 = require("./cloud-template-manager");
Object.defineProperty(exports, "WhatsAppCloudTemplateManager", { enumerable: true, get: function () { return cloud_template_manager_2.WhatsAppCloudTemplateManager; } });
//# sourceMappingURL=index.js.map