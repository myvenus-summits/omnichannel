import { OnGatewayConnection, OnGatewayDisconnect } from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import type { IMessage, IConversation } from '../interfaces';
/**
 * 소켓 payload 에는 고객 번호 · 이름 · 본문이 있다. 로그에는 payload 를 싣지 않고 이벤트 이름과 id 만 남긴다.
 */
export declare class OmnichannelGateway implements OnGatewayConnection, OnGatewayDisconnect {
    private readonly logger;
    server: Server;
    handleConnection(client: Socket): void;
    handleDisconnect(client: Socket): void;
    /**
     * 새 메시지 이벤트 발송
     */
    emitNewMessage(conversationId: number, message: IMessage): void;
    /**
     * 대화 목록 업데이트 (새 대화 생성 또는 메타데이터 변경)
     */
    emitConversationUpdate(conversation: IConversation): void;
    /**
     * 대화 상태 변경 알림 (open/closed/archived)
     */
    emitConversationStatusChange(conversationId: number, status: string): void;
    /**
     * 메시지 리액션 이벤트 발송
     */
    emitMessageReaction(conversationId: number | string, data: {
        messageId: number | string;
        emoji: string;
        action: 'react' | 'unreact';
        reactedBy: string;
    }): void;
    /**
     * 메시지 상태 변경 알림 (sent -> delivered -> read -> failed)
     */
    emitMessageStatusUpdate(conversationId: number, channelMessageId: string, status: string, errorMetadata?: {
        errorCode?: number;
        errorMessage?: string;
    }): void;
}
//# sourceMappingURL=omnichannel.gateway.d.ts.map