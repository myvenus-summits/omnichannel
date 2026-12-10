import { type CreateTemplateInput, type CreateTemplateResult, type ListTemplatesOptions, type ManagedTemplate, type TemplateManager, type TemplateReview, type WhatsAppCloudTemplateAccount } from './types';
export declare class WhatsAppCloudTemplateManager implements TemplateManager {
    private readonly account;
    readonly provider: "whatsapp_cloud";
    private readonly fetchImpl;
    private readonly now;
    private readonly maxImageBytes?;
    constructor(account: WhatsAppCloudTemplateAccount, options?: {
        fetchImpl?: typeof fetch;
        now?: () => number;
        maxImageBytes?: number;
    });
    private get root();
    private get templatesUrl();
    private toError;
    list(options?: ListTemplatesOptions): Promise<ManagedTemplate[]>;
    get(id: string): Promise<ManagedTemplate | null>;
    create(input: CreateTemplateInput): Promise<CreateTemplateResult>;
    private uploadHeaderImage;
    submitForReview(id: string): Promise<TemplateReview>;
    /** 이 메시징 계정에 없으면 `deleted`(MasterTemplateService 가 Twilio 404 를 다루는 방식과 같다). */
    getReview(id: string): Promise<TemplateReview>;
    delete(id: string): Promise<'deleted' | 'absent'>;
}
//# sourceMappingURL=cloud-template-manager.d.ts.map