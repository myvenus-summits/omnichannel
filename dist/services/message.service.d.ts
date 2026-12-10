import type { CreateMessageDto } from '../dto';
import type { IMessage, IMessageRepository } from '../interfaces';
import { type OmnichannelModuleOptions } from '../interfaces';
import { WhatsAppAdapter } from '../adapters/whatsapp.adapter';
import { InstagramAdapter } from '../adapters/instagram.adapter';
import { WhatsAppCloudAdapter } from '../adapters/whatsapp-cloud.adapter';
import { ConversationService } from './conversation.service';
import type { MessageDirection, MessageStatus } from '../types';
export declare class MessageService {
    private readonly messageRepository;
    private readonly moduleOptions;
    private readonly whatsappAdapter;
    private readonly instagramAdapter;
    private readonly conversationService;
    private readonly whatsappCloudAdapter?;
    private readonly logger;
    constructor(messageRepository: IMessageRepository, moduleOptions: OmnichannelModuleOptions | undefined, whatsappAdapter: WhatsAppAdapter, instagramAdapter: InstagramAdapter, conversationService: ConversationService, whatsappCloudAdapter?: WhatsAppCloudAdapter | undefined);
    /**
     * 대화 채널 + 채널 설정의 `whatsappProvider` 로 어댑터를 고른다(AXRND-188 C1).
     *
     * `meta_cloud` 인데 Cloud 어댑터가 없으면(모듈 배선 누락) Twilio 로 조용히 떨어지지 않고 던진다 —
     * 전환한 번호로 Twilio 가 보내면 sender 를 지운 뒤에는 전부 실패하고, 그 전에는 Twilio 요금이 나간다.
     */
    private adapterFor;
    /**
     * 호스트가 넘긴 템플릿 값(지금은 Twilio ContentSid)을 Cloud API 템플릿으로 바꾼다.
     * `cloud:<언어>:<이름>` 으로 넘겼으면 그대로 쓴다.
     */
    private resolveCloudTemplate;
    /**
     * channelConfigId로 동적 credentials 조회
     */
    private resolveCredentials;
    private resolveAutoAssigneeOnFirstReply;
    findByConversation(conversationId: number, options?: {
        limit?: number;
        before?: string;
    }): Promise<IMessage[]>;
    findOne(id: number): Promise<IMessage>;
    create(data: Partial<IMessage>): Promise<IMessage>;
    sendMessage(conversationId: number, dto: CreateMessageDto, senderUserId?: number, senderName?: string, senderRole?: string): Promise<IMessage>;
    createFromWebhook(conversationId: number, data: {
        channelMessageId: string;
        direction: MessageDirection;
        senderName?: string;
        contentType: string;
        contentText?: string;
        contentMediaUrl?: string;
        timestamp: Date;
        metadata?: Record<string, unknown>;
    }): Promise<IMessage>;
    updateStatus(channelMessageId: string, status: MessageStatus, errorMetadata?: {
        errorCode?: number;
        errorMessage?: string;
    }): Promise<void>;
    /**
     * 대화 메시지를 채널 API에서 가져와 누락된 메시지를 DB에 저장 (Instagram/WhatsApp)
     */
    syncMessages(conversationId: number): Promise<{
        synced: number;
        lastInboundAt: Date | null;
    }>;
    /**
     * @deprecated syncMessages()를 사용하세요
     */
    syncInstagramMessages(conversationId: number): Promise<{
        synced: number;
    }>;
    resendMessage(messageId: number): Promise<IMessage>;
}
//# sourceMappingURL=message.service.d.ts.map