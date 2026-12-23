import type { Request, Response } from 'express';
import { WebhookService } from '../services/webhook.service';
import { TwilioWebhookDto, MetaVerifyDto } from '../dto';
import { type OmnichannelModuleOptions } from '../interfaces';
export declare class WebhookController {
    private readonly options;
    private readonly webhookService;
    private readonly logger;
    private readonly appUrl;
    private readonly twilioAuthToken;
    private readonly webhookChannelResolver;
    constructor(options: OmnichannelModuleOptions | undefined, webhookService: WebhookService);
    handleTwilio(req: Request, payload: TwilioWebhookDto): Promise<{
        success: boolean;
        error?: undefined;
    } | {
        success: boolean;
        error: string;
    }>;
    verifyMeta(query: MetaVerifyDto): string;
    handleMeta(payload: unknown, res: Response): Promise<string>;
    verifyWhatsAppCloud(query: Record<string, unknown>, res: Response): string;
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
    handleWhatsAppCloud(req: Request, payload: unknown, res: Response): Promise<string>;
    handleTwilioStatus(req: Request, payload: unknown): Promise<{
        success: boolean;
    }>;
    private resolveAndValidateTwilioSignature;
    /**
     * 서명 없는 Twilio 웹훅을 받아도 되는가 — 호스트가 `allowUnsignedTwilioWebhooks: true` 를 준 로컬 개발만.
     * 운영(NODE_ENV=production)에서는 옵션이 켜져 있어도 받지 않는다.
     */
    private allowsUnsignedTwilioWebhooks;
}
//# sourceMappingURL=webhook.controller.d.ts.map