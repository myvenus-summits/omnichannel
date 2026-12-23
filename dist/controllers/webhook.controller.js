"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
var __param = (this && this.__param) || function (paramIndex, decorator) {
    return function (target, key) { decorator(target, key, paramIndex); }
};
var WebhookController_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.WebhookController = void 0;
const common_1 = require("@nestjs/common");
const swagger_1 = require("@nestjs/swagger");
const twilio_1 = require("twilio");
const webhook_service_1 = require("../services/webhook.service");
const dto_1 = require("../dto");
const interfaces_1 = require("../interfaces");
const signature_1 = require("../providers/whatsapp-cloud/signature");
const redact_1 = require("../utils/redact");
/**
 * Meta 웹훅 실패 응답. 예외를 던지지 않고 상태 코드만 정한다 — 던지면 호스트 전역 예외 필터가 받아
 * 요청 body(고객 DM 원문 · 번호)를 오류 알림(Slack 등)에 싣고, Meta 재전송마다 같은 알림이 반복된다.
 * 실패는 이 컨트롤러가 body 없이 로그로 남긴다.
 */
function reject(res, status, message) {
    res.status(status);
    return message;
}
let WebhookController = WebhookController_1 = class WebhookController {
    options;
    webhookService;
    logger = new common_1.Logger(WebhookController_1.name);
    appUrl;
    twilioAuthToken;
    webhookChannelResolver;
    constructor(options, webhookService) {
        this.options = options;
        this.webhookService = webhookService;
        this.appUrl = options?.appUrl ?? '';
        this.twilioAuthToken = options?.twilio?.authToken ?? '';
        this.webhookChannelResolver = options?.webhookChannelResolver ?? null;
    }
    async handleTwilio(req, payload) {
        const webhookUrl = `${this.appUrl}/webhooks/twilio`;
        const resolvedConfig = await this.resolveAndValidateTwilioSignature(req, webhookUrl, 'inbound');
        // Log webhook format for debugging
        const webhookFormat = payload.EventType
            ? 'Conversations API'
            : payload.SmsMessageSid || payload.MessageSid
                ? 'Messaging API'
                : 'Unknown';
        this.logger.log(`Received Twilio webhook (${webhookFormat}): ${payload.EventType ?? payload.SmsMessageSid ?? payload.MessageSid ?? 'N/A'}`);
        try {
            await this.webhookService.handleTwilioWebhook(payload, resolvedConfig);
            return { success: true };
        }
        catch (error) {
            this.logger.error('Failed to process Twilio webhook', error);
            return { success: false, error: 'Processing failed' };
        }
    }
    verifyMeta(query) {
        this.logger.log('Meta webhook verification request');
        if (query['hub.mode'] !== 'subscribe') {
            throw new common_1.BadRequestException('Invalid hub.mode');
        }
        const challenge = this.webhookService.verifyMetaWebhook(query['hub.verify_token'], query['hub.challenge']);
        if (challenge) {
            return challenge;
        }
        throw new common_1.BadRequestException('Verification failed');
    }
    async handleMeta(payload, res) {
        this.logger.log('Received Meta webhook');
        // 저장을 마친 뒤에 200 을 준다(AXRND-188). 예전처럼 먼저 200 을 주면 저장이 실패한 메시지를 Meta 가
        // 다시 보내지 않아 그대로 사라진다. 실패는 500 으로 돌려 Meta 가 다시 보내게 한다 — 이미 저장된
        // 메시지는 메시지 id 로 건너뛰므로 다시 받아도 안전하다.
        // 실패는 반드시 여기서 잡는다. 잡지 않으면 unhandled rejection 으로 서버 프로세스가 종료된다
        // (DEV-236: 12-09 myderma prod 약 2분 503).
        try {
            await this.webhookService.handleMetaWebhook(payload);
        }
        catch (error) {
            this.logger.error('Failed to process Meta webhook', errorText(error));
            return reject(res, common_1.HttpStatus.INTERNAL_SERVER_ERROR, 'Processing failed');
        }
        return 'EVENT_RECEIVED';
    }
    verifyWhatsAppCloud(query, res) {
        const challenge = (0, signature_1.answerHubChallenge)(query, this.options?.whatsappCloud?.webhookVerifyToken);
        if (challenge === null) {
            this.logger.warn('WhatsApp Cloud webhook verification failed');
            return reject(res, common_1.HttpStatus.FORBIDDEN, 'Verification failed');
        }
        return challenge;
    }
    /**
     * WhatsApp Cloud API 웹훅(AXRND-188).
     *
     * 서명은 호스트 미들웨어에 맡기지 않고 여기서 검증한다 — 서비스마다 미들웨어 동작이 달라(MD 는 실패해도
     * 통과, MD-793) 고객 메시지를 위조해 넣을 수 있는 경로가 생긴다.
     *
     * - 앱 시크릿 · rawBody 가 없으면 **500**: 우리 설정 문제다. Meta 가 다시 보내므로 고치면 메시지가 들어온다.
     * - 서명이 없거나 틀리면 **401**.
     * - 처리 실패는 **500**: Meta 가 요청 전체를 다시 보낸다(최대 7일).
     */
    async handleWhatsAppCloud(req, payload, res) {
        const appSecret = this.options?.whatsappCloud?.appSecret;
        const rawBody = req.rawBody;
        if (!appSecret || !Buffer.isBuffer(rawBody)) {
            this.logger.error(`WhatsApp Cloud 웹훅을 검증할 수 없다: ${!appSecret ? 'whatsappCloud.appSecret 미설정' : 'rawBody 없음(NestFactory.create 에 rawBody: true 필요)'}`);
            return reject(res, common_1.HttpStatus.INTERNAL_SERVER_ERROR, 'Webhook verification is not configured');
        }
        const reason = (0, signature_1.signatureFailureReason)(rawBody, req.headers['x-hub-signature-256'], appSecret);
        if (reason) {
            this.logger.warn(`Invalid WhatsApp Cloud webhook signature: ${reason}`);
            return reject(res, common_1.HttpStatus.UNAUTHORIZED, 'Invalid signature');
        }
        try {
            await this.webhookService.handleWhatsAppCloudWebhook(payload);
        }
        catch (error) {
            this.logger.error('Failed to process WhatsApp Cloud webhook', errorText(error));
            return reject(res, common_1.HttpStatus.INTERNAL_SERVER_ERROR, 'Processing failed');
        }
        return 'EVENT_RECEIVED';
    }
    async handleTwilioStatus(req, payload) {
        const webhookUrl = `${this.appUrl}/webhooks/twilio/status`;
        const resolvedConfig = await this.resolveAndValidateTwilioSignature(req, webhookUrl, 'status');
        this.logger.log('Received Twilio status callback');
        try {
            await this.webhookService.handleTwilioWebhook(payload, resolvedConfig);
            return { success: true };
        }
        catch (error) {
            this.logger.error('Failed to process Twilio status callback', error);
            return { success: false };
        }
    }
    async resolveAndValidateTwilioSignature(req, webhookUrl, webhookType = 'inbound') {
        const twilioSignature = req.headers['x-twilio-signature'];
        const body = req.body;
        let resolvedConfig = null;
        let authToken = this.twilioAuthToken;
        // 병원별 authToken 조회 시도
        if (this.webhookChannelResolver) {
            // Status callback: From = 비즈니스 번호 → 먼저 시도
            // Inbound message: To = 비즈니스 번호 → 먼저 시도
            const identifiers = webhookType === 'status'
                ? [body.From, body.To].filter(Boolean)
                : [body.To, body.From].filter(Boolean);
            for (const id of identifiers) {
                try {
                    const resolved = await this.webhookChannelResolver('whatsapp', id);
                    if (resolved?.twilio?.authToken) {
                        authToken = resolved.twilio.authToken;
                        resolvedConfig = resolved;
                        break;
                    }
                }
                catch (e) {
                    this.logger.warn(`Failed to resolve channel for ${(0, redact_1.maskIdentifier)(id)}: ${e}`);
                }
            }
        }
        // 서명 검증
        if (authToken && twilioSignature) {
            const isValid = (0, twilio_1.validateRequest)(authToken, twilioSignature, webhookUrl, body);
            if (!isValid) {
                this.logger.warn('Invalid Twilio signature detected');
                throw new common_1.UnauthorizedException('Invalid Twilio signature');
            }
        }
        else if (!this.allowsUnsignedTwilioWebhooks()) {
            // 서명 또는 토큰이 없으면 환경과 무관하게 거부한다 (MW-387). 1.21.1 까지는 NODE_ENV=production 에서만
            // 거부해서, staging 처럼 밖에서 닿는 비운영 환경이 서명 없는 요청으로 대화 · 메시지를 만들었다.
            this.logger.error(`Missing Twilio ${twilioSignature ? 'auth token' : 'signature'} — rejected (${webhookType})`);
            throw new common_1.UnauthorizedException('Twilio signature verification required');
        }
        return resolvedConfig;
    }
    /**
     * 서명 없는 Twilio 웹훅을 받아도 되는가 — 호스트가 `allowUnsignedTwilioWebhooks: true` 를 준 로컬 개발만.
     * 운영(NODE_ENV=production)에서는 옵션이 켜져 있어도 받지 않는다.
     */
    allowsUnsignedTwilioWebhooks() {
        return this.options?.allowUnsignedTwilioWebhooks === true && process.env['NODE_ENV'] !== 'production';
    }
};
exports.WebhookController = WebhookController;
__decorate([
    (0, common_1.Post)('twilio'),
    (0, common_1.HttpCode)(common_1.HttpStatus.OK),
    (0, swagger_1.ApiOperation)({ summary: 'Twilio Webhook 수신' }),
    (0, swagger_1.ApiResponse)({ status: 200, description: 'Webhook 처리 완료' }),
    (0, swagger_1.ApiResponse)({ status: 401, description: 'Invalid Twilio signature' }),
    __param(0, (0, common_1.Req)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, dto_1.TwilioWebhookDto]),
    __metadata("design:returntype", Promise)
], WebhookController.prototype, "handleTwilio", null);
__decorate([
    (0, common_1.Get)('meta'),
    (0, swagger_1.ApiOperation)({ summary: 'Meta Webhook 검증 (GET)' }),
    (0, swagger_1.ApiResponse)({ status: 200, description: 'Challenge 반환' }),
    (0, swagger_1.ApiResponse)({ status: 403, description: '검증 실패' }),
    __param(0, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [dto_1.MetaVerifyDto]),
    __metadata("design:returntype", void 0)
], WebhookController.prototype, "verifyMeta", null);
__decorate([
    (0, common_1.Post)('meta'),
    (0, common_1.HttpCode)(common_1.HttpStatus.OK),
    (0, swagger_1.ApiOperation)({ summary: 'Meta Webhook 수신 (Instagram/Messenger)' }),
    (0, swagger_1.ApiResponse)({ status: 200, description: 'Webhook 처리 완료' }),
    (0, swagger_1.ApiResponse)({ status: 500, description: '처리 실패 — Meta 가 다시 보낸다' }),
    __param(0, (0, common_1.Body)()),
    __param(1, (0, common_1.Res)({ passthrough: true })),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, Object]),
    __metadata("design:returntype", Promise)
], WebhookController.prototype, "handleMeta", null);
__decorate([
    (0, common_1.Get)('whatsapp-cloud'),
    (0, common_1.Header)('Content-Type', 'text/plain'),
    (0, swagger_1.ApiOperation)({ summary: 'WhatsApp Cloud API 웹훅 등록 검증 (GET)' }),
    (0, swagger_1.ApiResponse)({ status: 200, description: 'Challenge 반환' }),
    (0, swagger_1.ApiResponse)({ status: 403, description: '검증 실패' }),
    __param(0, (0, common_1.Query)()),
    __param(1, (0, common_1.Res)({ passthrough: true })),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, Object]),
    __metadata("design:returntype", void 0)
], WebhookController.prototype, "verifyWhatsAppCloud", null);
__decorate([
    (0, common_1.Post)('whatsapp-cloud'),
    (0, common_1.HttpCode)(common_1.HttpStatus.OK),
    (0, swagger_1.ApiExcludeEndpoint)(),
    __param(0, (0, common_1.Req)()),
    __param(1, (0, common_1.Body)()),
    __param(2, (0, common_1.Res)({ passthrough: true })),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, Object, Object]),
    __metadata("design:returntype", Promise)
], WebhookController.prototype, "handleWhatsAppCloud", null);
__decorate([
    (0, common_1.Post)('twilio/status'),
    (0, common_1.HttpCode)(common_1.HttpStatus.OK),
    (0, swagger_1.ApiExcludeEndpoint)(),
    __param(0, (0, common_1.Req)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, Object]),
    __metadata("design:returntype", Promise)
], WebhookController.prototype, "handleTwilioStatus", null);
exports.WebhookController = WebhookController = WebhookController_1 = __decorate([
    (0, swagger_1.ApiTags)('Webhooks'),
    (0, common_1.Controller)('webhooks'),
    __param(0, (0, common_1.Optional)()),
    __param(0, (0, common_1.Inject)(interfaces_1.OMNICHANNEL_MODULE_OPTIONS)),
    __metadata("design:paramtypes", [Object, webhook_service_1.WebhookService])
], WebhookController);
/**
 * 실패 로그 — stack 째 남기되 번호처럼 보이는 숫자열은 가린다. 호스트 훅(AXRND-501)이 던진 오류가 여기까지
 * 올라오므로, 그 메시지에 고객 번호가 실려 와도 로그에 남기지 않는다.
 */
function errorText(error) {
    return (0, redact_1.redactDigits)(error instanceof Error ? error.stack ?? error.message : String(error), 4000);
}
//# sourceMappingURL=webhook.controller.js.map