# @myvenus-summits/omnichannel

NestJS용 옴니채널 메시징 모듈입니다. WhatsApp, Instagram DM 등 다양한 채널을 통합 관리합니다.

> **v1.0.0 Breaking Change:** 모든 TypeORM 엔티티가 제거되었습니다. 이제 인터페이스 기반으로 동작하며, Repository를 직접 구현하여 주입해야 합니다.

## 목차

- [설치](#설치)
- [빠른 시작](#빠른-시작)
- [상세 연동 가이드](#상세-연동-가이드)
  - [1. 엔티티 정의](#1-엔티티-정의)
  - [2. Repository 구현](#2-repository-구현)
  - [3. 모듈 등록](#3-모듈-등록)
  - [4. 환경변수 설정](#4-환경변수-설정)
  - [5. Webhook 설정](#5-webhook-설정)
- [API 레퍼런스](#api-레퍼런스)
- [인터페이스](#인터페이스)
- [채널별 기능](#채널별-기능)
- [문제 해결](#문제-해결-troubleshooting)
- [마이그레이션 가이드](#마이그레이션-가이드-v0x--v10)

---

## 설치

```bash
npm install github:myvenus-summits/omnichannel
```

### Peer Dependencies

```bash
npm install @nestjs/common @nestjs/core @nestjs/config @nestjs/swagger \
  @nestjs/websockets @nestjs/platform-socket.io \
  class-validator class-transformer reflect-metadata rxjs socket.io
```

---

## 빠른 시작

```typescript
// app.module.ts
import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { OmnichannelModule } from '@myvenus-summits/omnichannel';

import { ConversationEntity, MessageEntity, QuickReplyEntity } from './entities';
import {
  TypeOrmConversationRepository,
  TypeOrmMessageRepository,
  TypeOrmQuickReplyRepository,
} from './repositories';

@Module({
  imports: [
    ConfigModule.forRoot(),
    TypeOrmModule.forFeature([ConversationEntity, MessageEntity, QuickReplyEntity]),
    
    OmnichannelModule.forRootAsync({
      imports: [
        ConfigModule,
        TypeOrmModule.forFeature([ConversationEntity, MessageEntity, QuickReplyEntity]),
      ],
      extraProviders: [
        TypeOrmConversationRepository,
        TypeOrmMessageRepository,
        TypeOrmQuickReplyRepository,
      ],
      useFactory: (
        config: ConfigService,
        conversationRepo: TypeOrmConversationRepository,
        messageRepo: TypeOrmMessageRepository,
        quickReplyRepo: TypeOrmQuickReplyRepository,
      ) => ({
        repositories: {
          conversationRepository: conversationRepo,
          messageRepository: messageRepo,
          quickReplyRepository: quickReplyRepo,
        },
        twilio: {
          accountSid: config.get('TWILIO_ACCOUNT_SID')!,
          authToken: config.get('TWILIO_AUTH_TOKEN')!,
          whatsappNumber: config.get('TWILIO_WHATSAPP_NUMBER'),
        },
        meta: {
          appId: config.get('META_APP_ID')!,
          appSecret: config.get('META_APP_SECRET')!,
          accessToken: config.get('META_ACCESS_TOKEN')!,
          webhookVerifyToken: config.get('META_WEBHOOK_VERIFY_TOKEN')!,
        },
        appUrl: config.get('APP_URL'),
      }),
      inject: [
        ConfigService,
        TypeOrmConversationRepository,
        TypeOrmMessageRepository,
        TypeOrmQuickReplyRepository,
      ],
    }),
  ],
})
export class AppModule {}
```

---

## 상세 연동 가이드

### 1. 엔티티 정의

모듈에서 제공하는 인터페이스를 구현하여 엔티티를 정의합니다. TypeORM, Prisma, MikroORM 등 어떤 ORM도 사용 가능합니다.

#### Conversation 엔티티

```typescript
// entities/conversation.entity.ts
import {
  Entity,
  Column,
  PrimaryGeneratedColumn,
  CreateDateColumn,
  UpdateDateColumn,
  Index,
} from 'typeorm';
import { IConversation } from '@myvenus-summits/omnichannel';

@Entity('omni_conversations')
@Index('idx_conversation_channel', ['channel'])
@Index('idx_conversation_status', ['status'])
@Index('idx_conversation_assigned', ['assignedUserId'])
export class ConversationEntity implements IConversation {
  @PrimaryGeneratedColumn({ type: 'bigint' })
  id!: number;

  @Column({ type: 'varchar', length: 20 })
  channel!: 'whatsapp' | 'instagram' | 'line';

  @Column({ name: 'channel_conversation_id', type: 'varchar', length: 255, unique: true })
  channelConversationId!: string;

  @Column({ name: 'contact_identifier', type: 'varchar', length: 255 })
  contactIdentifier!: string;

  @Column({ name: 'contact_name', type: 'varchar', length: 255, nullable: true })
  contactName!: string | null;

  @Column({ type: 'varchar', length: 20, default: 'open' })
  status!: 'open' | 'closed' | 'snoozed';

  @Column({ type: 'simple-array', default: '' })
  tags!: string[];

  @Column({ name: 'assigned_user_id', type: 'int', nullable: true })
  assignedUserId!: number | null;

  @Column({ name: 'unread_count', type: 'int', default: 0 })
  unreadCount!: number;

  @Column({ name: 'last_message_at', type: 'timestamp', nullable: true })
  lastMessageAt!: Date | null;

  @Column({ name: 'last_message_preview', type: 'text', nullable: true })
  lastMessagePreview!: string | null;

  @Column({ type: 'jsonb', nullable: true })
  metadata!: Record<string, unknown> | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: Date;
}
```

#### Message 엔티티

```typescript
// entities/message.entity.ts
import {
  Entity,
  Column,
  PrimaryGeneratedColumn,
  CreateDateColumn,
  Index,
  ManyToOne,
  JoinColumn,
} from 'typeorm';
import { IMessage } from '@myvenus-summits/omnichannel';
import { ConversationEntity } from './conversation.entity';

@Entity('omni_messages')
@Index('idx_message_conversation', ['conversationId'])
@Index('idx_message_channel_id', ['channelMessageId'])
export class MessageEntity implements IMessage {
  @PrimaryGeneratedColumn({ type: 'bigint' })
  id!: number;

  @Column({ name: 'conversation_id', type: 'bigint' })
  conversationId!: number;

  @Column({ name: 'channel_message_id', type: 'varchar', length: 255, unique: true })
  channelMessageId!: string;

  @Column({ type: 'varchar', length: 10 })
  direction!: 'inbound' | 'outbound';

  @Column({ name: 'sender_name', type: 'varchar', length: 255, nullable: true })
  senderName!: string | null;

  @Column({ name: 'sender_user_id', type: 'int', nullable: true })
  senderUserId!: number | null;

  @Column({ name: 'content_type', type: 'varchar', length: 20 })
  contentType!: 'text' | 'image' | 'video' | 'file' | 'template';

  @Column({ name: 'content_text', type: 'text', nullable: true })
  contentText!: string | null;

  @Column({ name: 'content_media_url', type: 'varchar', length: 500, nullable: true })
  contentMediaUrl!: string | null;

  @Column({ type: 'varchar', length: 20, default: 'sent' })
  status!: 'pending' | 'sent' | 'delivered' | 'read' | 'failed';

  @Column({ type: 'jsonb', nullable: true })
  metadata!: Record<string, unknown> | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  // Relations (optional)
  @ManyToOne(() => ConversationEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'conversation_id' })
  conversation?: ConversationEntity;
}
```

#### QuickReply 엔티티

```typescript
// entities/quick-reply.entity.ts
import {
  Entity,
  Column,
  PrimaryGeneratedColumn,
  CreateDateColumn,
  UpdateDateColumn,
  Index,
} from 'typeorm';
import { IQuickReply } from '@myvenus-summits/omnichannel';

@Entity('omni_quick_replies')
@Index('idx_quick_reply_shortcut', ['shortcut'], { unique: true, where: 'shortcut IS NOT NULL' })
export class QuickReplyEntity implements IQuickReply {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column({ type: 'varchar', length: 100 })
  title!: string;

  @Column({ type: 'text' })
  content!: string;

  @Column({ type: 'varchar', length: 50, nullable: true })
  shortcut!: string | null;

  @Column({ name: 'usage_count', type: 'int', default: 0 })
  usageCount!: number;

  @Column({ name: 'is_active', type: 'boolean', default: true })
  isActive!: boolean;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: Date;
}
```

#### ContactChannel 엔티티 (선택)

```typescript
// entities/contact-channel.entity.ts
import {
  Entity,
  Column,
  PrimaryGeneratedColumn,
  CreateDateColumn,
  UpdateDateColumn,
  Index,
} from 'typeorm';
import { IContactChannel } from '@myvenus-summits/omnichannel';

@Entity('omni_contact_channels')
@Index('idx_contact_channel_identifier', ['channel', 'channelIdentifier'], { unique: true })
export class ContactChannelEntity implements IContactChannel {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column({ name: 'contact_id', type: 'int', nullable: true })
  contactId!: number | null;

  @Column({ type: 'varchar', length: 20 })
  channel!: 'whatsapp' | 'instagram' | 'line';

  @Column({ name: 'channel_identifier', type: 'varchar', length: 255 })
  channelIdentifier!: string;

  @Column({ name: 'channel_display_name', type: 'varchar', length: 255, nullable: true })
  channelDisplayName!: string | null;

  @Column({ name: 'channel_profile_url', type: 'varchar', length: 500, nullable: true })
  channelProfileUrl!: string | null;

  @Column({ type: 'jsonb', nullable: true })
  metadata!: Record<string, unknown> | null;

  @Column({ name: 'last_contacted_at', type: 'timestamp', nullable: true })
  lastContactedAt!: Date | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: Date;
}
```

### 엔티티 Index 파일

```typescript
// entities/index.ts
export { ConversationEntity } from './conversation.entity';
export { MessageEntity } from './message.entity';
export { QuickReplyEntity } from './quick-reply.entity';
export { ContactChannelEntity } from './contact-channel.entity';
```

---

### 2. Repository 구현

Repository 인터페이스를 구현하여 데이터 접근 계층을 정의합니다.

#### IConversationRepository 구현

```typescript
// repositories/conversation.repository.ts
import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, ILike, In } from 'typeorm';
import {
  IConversationRepository,
  IConversation,
  CreateConversationData,
  UpdateConversationData,
  PaginatedResult,
} from '@myvenus-summits/omnichannel';
import { ConversationEntity } from '../entities';

@Injectable()
export class TypeOrmConversationRepository implements IConversationRepository {
  constructor(
    @InjectRepository(ConversationEntity)
    private readonly repo: Repository<ConversationEntity>,
  ) {}

  async findAll(filter: {
    channel?: string;
    status?: string;
    assignedUserId?: number;
    unassigned?: boolean;
    tags?: string[];
    search?: string;
    page?: number;
    limit?: number;
  }): Promise<PaginatedResult<IConversation>> {
    const page = filter.page ?? 1;
    const limit = filter.limit ?? 20;
    const skip = (page - 1) * limit;

    const qb = this.repo.createQueryBuilder('conv');

    if (filter.channel) {
      qb.andWhere('conv.channel = :channel', { channel: filter.channel });
    }

    if (filter.status) {
      qb.andWhere('conv.status = :status', { status: filter.status });
    }

    if (filter.assignedUserId !== undefined) {
      qb.andWhere('conv.assignedUserId = :assignedUserId', {
        assignedUserId: filter.assignedUserId,
      });
    }

    if (filter.unassigned) {
      qb.andWhere('conv.assignedUserId IS NULL');
    }

    if (filter.tags && filter.tags.length > 0) {
      // PostgreSQL array overlap 연산자 사용
      qb.andWhere('conv.tags && :tags', { tags: filter.tags });
    }

    if (filter.search) {
      qb.andWhere(
        '(conv.contactName ILIKE :search OR conv.contactIdentifier ILIKE :search)',
        { search: `%${filter.search}%` },
      );
    }

    qb.orderBy('conv.lastMessageAt', 'DESC', 'NULLS LAST')
      .skip(skip)
      .take(limit);

    const [items, total] = await qb.getManyAndCount();

    return {
      items,
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  async findOne(id: number): Promise<IConversation | null> {
    return this.repo.findOne({ where: { id } });
  }

  async findByChannelConversationId(
    channelConversationId: string,
  ): Promise<IConversation | null> {
    return this.repo.findOne({ where: { channelConversationId } });
  }

  async create(data: Partial<CreateConversationData>): Promise<IConversation> {
    const entity = this.repo.create({
      ...data,
      tags: data.tags ?? [],
      unreadCount: data.unreadCount ?? 0,
      status: data.status ?? 'open',
    });
    return this.repo.save(entity);
  }

  async update(id: number, data: UpdateConversationData): Promise<IConversation> {
    await this.repo.update(id, data);
    const updated = await this.findOne(id);
    if (!updated) {
      throw new Error(`Conversation with id ${id} not found`);
    }
    return updated;
  }

  async incrementUnreadCount(id: number): Promise<void> {
    await this.repo.increment({ id }, 'unreadCount', 1);
  }

  async updateLastMessage(id: number, preview: string, timestamp: Date): Promise<void> {
    await this.repo.update(id, {
      lastMessagePreview: preview,
      lastMessageAt: timestamp,
    });
  }
}
```

#### IMessageRepository 구현

```typescript
// repositories/message.repository.ts
import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, LessThan } from 'typeorm';
import {
  IMessageRepository,
  IMessage,
  CreateMessageData,
} from '@myvenus-summits/omnichannel';
import { MessageEntity } from '../entities';

@Injectable()
export class TypeOrmMessageRepository implements IMessageRepository {
  constructor(
    @InjectRepository(MessageEntity)
    private readonly repo: Repository<MessageEntity>,
  ) {}

  async findByConversation(
    conversationId: number,
    options?: { limit?: number; before?: string },
  ): Promise<IMessage[]> {
    const limit = options?.limit ?? 50;

    const qb = this.repo
      .createQueryBuilder('msg')
      .where('msg.conversationId = :conversationId', { conversationId })
      .orderBy('msg.createdAt', 'DESC')
      .take(limit);

    if (options?.before) {
      // before는 channelMessageId를 기준으로 함
      const beforeMessage = await this.repo.findOne({
        where: { channelMessageId: options.before },
      });
      if (beforeMessage) {
        qb.andWhere('msg.createdAt < :beforeDate', {
          beforeDate: beforeMessage.createdAt,
        });
      }
    }

    const messages = await qb.getMany();

    // 최신순 정렬 후 시간순으로 반환
    return messages.reverse();
  }

  async findOne(id: number): Promise<IMessage | null> {
    return this.repo.findOne({ where: { id } });
  }

  async findByChannelMessageId(channelMessageId: string): Promise<IMessage | null> {
    return this.repo.findOne({ where: { channelMessageId } });
  }

  async create(data: Partial<CreateMessageData>): Promise<IMessage> {
    const entity = this.repo.create({
      ...data,
      status: data.status ?? 'sent',
    });
    return this.repo.save(entity);
  }

  async updateStatus(channelMessageId: string, status: string): Promise<void> {
    await this.repo.update(
      { channelMessageId },
      { status: status as IMessage['status'] },
    );
  }
}
```

#### IQuickReplyRepository 구현

```typescript
// repositories/quick-reply.repository.ts
import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, ILike } from 'typeorm';
import {
  IQuickReplyRepository,
  IQuickReply,
  CreateQuickReplyData,
  UpdateQuickReplyData,
} from '@myvenus-summits/omnichannel';
import { QuickReplyEntity } from '../entities';

@Injectable()
export class TypeOrmQuickReplyRepository implements IQuickReplyRepository {
  constructor(
    @InjectRepository(QuickReplyEntity)
    private readonly repo: Repository<QuickReplyEntity>,
  ) {}

  async findAll(query: {
    search?: string;
    activeOnly?: boolean;
  }): Promise<IQuickReply[]> {
    const qb = this.repo.createQueryBuilder('qr');

    if (query.activeOnly) {
      qb.andWhere('qr.isActive = :isActive', { isActive: true });
    }

    if (query.search) {
      qb.andWhere(
        '(qr.title ILIKE :search OR qr.content ILIKE :search OR qr.shortcut ILIKE :search)',
        { search: `%${query.search}%` },
      );
    }

    qb.orderBy('qr.usageCount', 'DESC');

    return qb.getMany();
  }

  async findOne(id: number): Promise<IQuickReply | null> {
    return this.repo.findOne({ where: { id } });
  }

  async findByShortcut(shortcut: string): Promise<IQuickReply | null> {
    return this.repo.findOne({ where: { shortcut, isActive: true } });
  }

  async create(data: Partial<CreateQuickReplyData>): Promise<IQuickReply> {
    const entity = this.repo.create({
      ...data,
      usageCount: 0,
      isActive: data.isActive ?? true,
    });
    return this.repo.save(entity);
  }

  async update(id: number, data: UpdateQuickReplyData): Promise<IQuickReply> {
    await this.repo.update(id, data);
    const updated = await this.findOne(id);
    if (!updated) {
      throw new Error(`QuickReply with id ${id} not found`);
    }
    return updated;
  }

  async delete(id: number): Promise<void> {
    await this.repo.delete(id);
  }

  async incrementUsage(id: number): Promise<void> {
    await this.repo.increment({ id }, 'usageCount', 1);
  }
}
```

#### Repository Index 파일

```typescript
// repositories/index.ts
export { TypeOrmConversationRepository } from './conversation.repository';
export { TypeOrmMessageRepository } from './message.repository';
export { TypeOrmQuickReplyRepository } from './quick-reply.repository';
```

---

### 3. 모듈 등록

#### forRootAsync() 설정

```typescript
// app.module.ts
import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { OmnichannelModule } from '@myvenus-summits/omnichannel';

import {
  ConversationEntity,
  MessageEntity,
  QuickReplyEntity,
  ContactChannelEntity,
} from './entities';

import {
  TypeOrmConversationRepository,
  TypeOrmMessageRepository,
  TypeOrmQuickReplyRepository,
} from './repositories';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    
    TypeOrmModule.forRootAsync({
      imports: [ConfigModule],
      useFactory: (config: ConfigService) => ({
        type: 'postgres',
        url: config.get('DATABASE_URL'),
        entities: [
          ConversationEntity,
          MessageEntity,
          QuickReplyEntity,
          ContactChannelEntity,
        ],
        synchronize: config.get('NODE_ENV') !== 'production',
      }),
      inject: [ConfigService],
    }),

    TypeOrmModule.forFeature([
      ConversationEntity,
      MessageEntity,
      QuickReplyEntity,
    ]),

    OmnichannelModule.forRootAsync({
      imports: [
        ConfigModule,
        TypeOrmModule.forFeature([
          ConversationEntity,
          MessageEntity,
          QuickReplyEntity,
        ]),
      ],
      extraProviders: [
        TypeOrmConversationRepository,
        TypeOrmMessageRepository,
        TypeOrmQuickReplyRepository,
      ],
      useFactory: (
        config: ConfigService,
        conversationRepo: TypeOrmConversationRepository,
        messageRepo: TypeOrmMessageRepository,
        quickReplyRepo: TypeOrmQuickReplyRepository,
      ) => ({
        // Repository 설정 (필수)
        repositories: {
          conversationRepository: conversationRepo,
          messageRepository: messageRepo,
          quickReplyRepository: quickReplyRepo,
        },

        // Twilio 설정 (WhatsApp용)
        twilio: {
          accountSid: config.get('TWILIO_ACCOUNT_SID')!,
          authToken: config.get('TWILIO_AUTH_TOKEN')!,
          whatsappNumber: config.get('TWILIO_WHATSAPP_NUMBER'),
          conversationsServiceSid: config.get('TWILIO_CONVERSATIONS_SERVICE_SID'),
          apiKeySid: config.get('TWILIO_API_KEY_SID'),
          apiKeySecret: config.get('TWILIO_API_KEY_SECRET'),
        },

        // Meta 설정 (Instagram용)
        meta: {
          appId: config.get('META_APP_ID')!,
          appSecret: config.get('META_APP_SECRET')!,
          accessToken: config.get('META_ACCESS_TOKEN')!,
          webhookVerifyToken: config.get('META_WEBHOOK_VERIFY_TOKEN')!,
        },

        // 애플리케이션 URL
        appUrl: config.get('APP_URL'),

        // WebSocket 게이트웨이 (기본값: true)
        enableWebSocket: true,

        // 컨트롤러 등록 (기본값: true)
        enableControllers: true,
      }),
      inject: [
        ConfigService,
        TypeOrmConversationRepository,
        TypeOrmMessageRepository,
        TypeOrmQuickReplyRepository,
      ],
    }),
  ],
})
export class AppModule {}
```

#### 컨트롤러 비활성화 후 직접 구현

```typescript
OmnichannelModule.forRootAsync({
  // ...
  useFactory: (...) => ({
    // ...
    enableControllers: false,  // 기본 컨트롤러 비활성화
  }),
}),
```

그런 다음 직접 컨트롤러를 구현하여 추가적인 인증/권한 로직을 적용할 수 있습니다:

```typescript
// custom-conversation.controller.ts
import { Controller, Get, UseGuards } from '@nestjs/common';
import { ConversationService } from '@myvenus-summits/omnichannel';
import { JwtAuthGuard } from './guards';

@Controller('api/conversations')
@UseGuards(JwtAuthGuard)
export class CustomConversationController {
  constructor(private readonly conversationService: ConversationService) {}

  @Get()
  async findAll() {
    return this.conversationService.findAll({ status: 'open' });
  }
}
```

---

### 4. 환경변수 설정

#### `.env` 파일 예시

```env
# 애플리케이션
APP_URL=https://your-app.com
NODE_ENV=development

# 데이터베이스
DATABASE_URL=postgresql://user:password@localhost:5432/myvenus

# Twilio (WhatsApp)
TWILIO_ACCOUNT_SID=ACxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
TWILIO_AUTH_TOKEN=your_auth_token
TWILIO_WHATSAPP_NUMBER=+14155238886
TWILIO_CONVERSATIONS_SERVICE_SID=ISxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
TWILIO_API_KEY_SID=SKxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
TWILIO_API_KEY_SECRET=your_api_key_secret

# Meta (Instagram)
META_APP_ID=123456789012345
META_APP_SECRET=your_app_secret
META_ACCESS_TOKEN=your_page_access_token
META_WEBHOOK_VERIFY_TOKEN=your_custom_verify_token
```

#### Twilio 설정 상세

| 환경변수 | 설명 | 필수 |
|---------|------|-----|
| `TWILIO_ACCOUNT_SID` | Twilio Account SID | ✅ |
| `TWILIO_AUTH_TOKEN` | Twilio Auth Token | ✅ |
| `TWILIO_WHATSAPP_NUMBER` | Twilio WhatsApp 전화번호 (예: +14155238886) | ✅ |
| `TWILIO_CONVERSATIONS_SERVICE_SID` | Conversations API Service SID | 선택 |
| `TWILIO_API_KEY_SID` | API Key SID (SDK 토큰 발급용) | 선택 |
| `TWILIO_API_KEY_SECRET` | API Key Secret | 선택 |

#### Meta 설정 상세

| 환경변수 | 설명 | 필수 |
|---------|------|-----|
| `META_APP_ID` | Meta App ID | ✅ |
| `META_APP_SECRET` | Meta App Secret | ✅ |
| `META_ACCESS_TOKEN` | Instagram 페이지 Access Token | ✅ |
| `META_WEBHOOK_VERIFY_TOKEN` | Webhook 검증용 토큰 (직접 생성) | ✅ |

---

### 5. Webhook 설정

#### Twilio Console 설정 (WhatsApp)

1. [Twilio Console](https://console.twilio.com)에 로그인

2. **Messaging > Try it out > Send a WhatsApp message** 에서 Sandbox 설정 (개발용)

3. **Messaging > Settings > WhatsApp sandbox settings** 에서:
   - **WHEN A MESSAGE COMES IN**: `https://your-app.com/webhooks/twilio`
   - **STATUS CALLBACK URL**: `https://your-app.com/webhooks/twilio`
   - HTTP Method: `POST`

4. 프로덕션의 경우 **Messaging > Senders > WhatsApp senders** 에서 비즈니스 프로필 설정

```
┌─────────────────────────────────────────────────────────────┐
│                    Twilio Console                           │
├─────────────────────────────────────────────────────────────┤
│  Messaging > Settings > WhatsApp sandbox settings           │
│                                                             │
│  WHEN A MESSAGE COMES IN                                    │
│  ┌─────────────────────────────────────────────────────┐   │
│  │ https://your-app.com/webhooks/twilio                │   │
│  └─────────────────────────────────────────────────────┘   │
│                                                             │
│  STATUS CALLBACK URL                                        │
│  ┌─────────────────────────────────────────────────────┐   │
│  │ https://your-app.com/webhooks/twilio                │   │
│  └─────────────────────────────────────────────────────┘   │
│                                                             │
│  HTTP Method: [POST ▼]                                      │
└─────────────────────────────────────────────────────────────┘
```

#### Meta Developer Console 설정 (Instagram)

1. [Meta for Developers](https://developers.facebook.com)에서 앱 생성

2. **Instagram > API setup with Instagram Login** 활성화

3. **Webhooks** 추가:
   - Callback URL: `https://your-app.com/webhooks/meta`
   - Verify Token: `META_WEBHOOK_VERIFY_TOKEN` 환경변수 값과 동일하게 설정

4. 구독할 필드 선택:
   - `messages` - 메시지 수신
   - `messaging_postbacks` - 버튼 클릭
   - `message_deliveries` - 전송 확인
   - `message_reads` - 읽음 확인

5. **App Review** 를 통해 권한 승인 받기:
   - `instagram_basic`
   - `instagram_manage_messages`
   - `pages_messaging`

```
┌─────────────────────────────────────────────────────────────┐
│                Meta Developer Console                        │
├─────────────────────────────────────────────────────────────┤
│  Instagram > Webhooks                                        │
│                                                             │
│  Callback URL                                               │
│  ┌─────────────────────────────────────────────────────┐   │
│  │ https://your-app.com/webhooks/meta                  │   │
│  └─────────────────────────────────────────────────────┘   │
│                                                             │
│  Verify Token                                               │
│  ┌─────────────────────────────────────────────────────┐   │
│  │ your_custom_verify_token                            │   │
│  └─────────────────────────────────────────────────────┘   │
│                                                             │
│  Subscribed Fields:                                         │
│  ☑ messages                                                │
│  ☑ messaging_postbacks                                     │
│  ☑ message_deliveries                                      │
│  ☑ message_reads                                           │
└─────────────────────────────────────────────────────────────┘
```

---

## API 레퍼런스

`enableControllers: true` (기본값) 설정 시 다음 엔드포인트가 자동 등록됩니다.

### Conversations API

| Method | Endpoint | 설명 |
|--------|----------|------|
| `GET` | `/omnichannel/conversations` | 대화 목록 조회 |
| `GET` | `/omnichannel/conversations/:id` | 대화 상세 조회 |
| `GET` | `/omnichannel/conversations/:id/messages` | 대화 메시지 조회 |
| `POST` | `/omnichannel/conversations/:id/messages` | 메시지 발송 |
| `PATCH` | `/omnichannel/conversations/:id/assign` | 담당자 배정 |
| `PATCH` | `/omnichannel/conversations/:id/tags` | 태그 수정 |
| `PATCH` | `/omnichannel/conversations/:id/status` | 상태 변경 |
| `PATCH` | `/omnichannel/conversations/:id/read` | 읽음 처리 |

#### 대화 목록 조회 파라미터

```typescript
GET /omnichannel/conversations?channel=whatsapp&status=open&page=1&limit=20
```

| 파라미터 | 타입 | 설명 |
|---------|------|------|
| `channel` | `whatsapp` \| `instagram` \| `line` | 채널 필터 |
| `status` | `open` \| `closed` \| `snoozed` | 상태 필터 |
| `assignedUserId` | `number` | 담당자 ID |
| `unassigned` | `boolean` | 미배정 대화만 |
| `tags` | `string[]` | 태그 필터 |
| `search` | `string` | 검색어 (이름, 식별자) |
| `page` | `number` | 페이지 번호 (기본값: 1) |
| `limit` | `number` | 페이지 크기 (기본값: 20) |

#### 메시지 발송 요청 본문

```typescript
POST /omnichannel/conversations/:id/messages
Content-Type: application/json

{
  "contentType": "text",
  "contentText": "안녕하세요, 문의 감사합니다."
}
```

```typescript
// 이미지 발송
{
  "contentType": "image",
  "contentMediaUrl": "https://example.com/image.jpg"
}

// 템플릿 발송 (WhatsApp HSM)
{
  "contentType": "template",
  "templateId": "welcome_template",
  "templateVariables": {
    "name": "홍길동",
    "clinic": "마이비너스"
  }
}
```

### Quick Replies API

| Method | Endpoint | 설명 |
|--------|----------|------|
| `GET` | `/omnichannel/quick-replies` | 빠른 답변 목록 |
| `POST` | `/omnichannel/quick-replies` | 빠른 답변 생성 |
| `PATCH` | `/omnichannel/quick-replies/:id` | 빠른 답변 수정 |
| `DELETE` | `/omnichannel/quick-replies/:id` | 빠른 답변 삭제 |

### Webhook Endpoints

| Method | Endpoint | 설명 |
|--------|----------|------|
| `POST` | `/webhooks/twilio` | Twilio 웹훅 수신 |
| `GET` | `/webhooks/meta` | Meta 웹훅 검증 |
| `POST` | `/webhooks/meta` | Meta 웹훅 수신 (Instagram). 저장을 마친 뒤 200, 실패는 500 |
| `GET` | `/webhooks/whatsapp-cloud` | WhatsApp Cloud API 웹훅 검증 |
| `POST` | `/webhooks/whatsapp-cloud` | WhatsApp Cloud API 웹훅 수신. 서명을 패키지가 검증한다 |

---

## 인터페이스

모듈에서 제공하는 모든 인터페이스입니다.

```typescript
import {
  // 엔티티 인터페이스
  IConversation,
  IMessage,
  IQuickReply,
  IContactChannel,

  // 데이터 타입
  CreateConversationData,
  UpdateConversationData,
  CreateMessageData,
  UpdateMessageData,
  CreateQuickReplyData,
  UpdateQuickReplyData,
  CreateContactChannelData,
  UpdateContactChannelData,
  PaginatedResult,

  // Repository 인터페이스
  IConversationRepository,
  IMessageRepository,
  IQuickReplyRepository,
  IContactChannelRepository,

  // Repository 토큰
  CONVERSATION_REPOSITORY,
  MESSAGE_REPOSITORY,
  QUICK_REPLY_REPOSITORY,
  CONTACT_CHANNEL_REPOSITORY,

  // 모듈 옵션
  OmnichannelModuleOptions,
  OmnichannelModuleAsyncOptions,
  TwilioConfig,
  MetaConfig,
  RepositoryConfig,

  // 타입
  ChannelType,          // 'whatsapp' | 'instagram' | 'line'
  ConversationStatus,   // 'open' | 'closed' | 'snoozed'
  MessageDirection,     // 'inbound' | 'outbound'
  MessageContentType,   // 'text' | 'image' | 'video' | 'file' | 'template'
  MessageStatus,        // 'pending' | 'sent' | 'delivered' | 'read' | 'failed'
  MessageContent,
  SendMessageResult,
  NormalizedMessage,
  NormalizedWebhookEvent,

  // 서비스
  ConversationService,
  MessageService,
  WebhookService,
  QuickReplyService,

  // 어댑터
  WhatsAppAdapter,
  InstagramAdapter,
  ChannelAdapter,

  // 게이트웨이
  OmnichannelGateway,
} from '@myvenus-summits/omnichannel';
```

---

## 채널별 기능

### WhatsApp (Twilio)

Twilio의 WhatsApp Business API를 사용합니다.

#### 지원 기능

| 기능 | 지원 |
|-----|-----|
| 텍스트 메시지 발송 | ✅ |
| 이미지/미디어 발송 | ✅ |
| 템플릿 메시지 (HSM) | ✅ |
| 메시지 상태 추적 | ✅ |
| 대화 이력 조회 | ✅ |
| SDK 토큰 발급 | ✅ |

#### WhatsApp 템플릿 메시지 발송

```typescript
// 24시간 세션 외에는 템플릿 메시지만 발송 가능
const result = await messageService.sendMessage(conversationId, {
  contentType: 'template',
  templateId: 'HXxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx', // Twilio Content SID
  templateVariables: {
    '1': '홍길동',     // {{1}}
    '2': '예약 확인',  // {{2}}
  },
});
```

#### Twilio Conversations SDK 연동

```typescript
// 클라이언트용 토큰 발급
const token = await whatsAppAdapter.generateAccessToken('user-identity');
```

### WhatsApp (Cloud API — Meta 직결)

`@since 1.11.0`. Twilio 와 같은 `whatsapp` 채널을 맡고, 채널(번호)마다 `whatsappProvider` 로 고른다.
값이 없으면 `twilio` 라서 기존 채널은 아무것도 바뀌지 않는다.

#### 연동 체크리스트

1. **rawBody**: `NestFactory.create(AppModule, { rawBody: true })` 또는 `/webhooks/whatsapp-cloud` 요청의
   `req.rawBody` 에 원본 `Buffer` 를 남긴다. 없으면 모든 요청을 500 으로 거부한다(서명을 검증할 수 없다).
2. **인증 미들웨어**: JWT 등으로 `/webhooks/*` 를 막고 있으면 `/webhooks/whatsapp-cloud` 를 허용 목록에 넣는다
   (정확 일치 목록이면 그 경로 그대로). 서명은 패키지가 검증하므로 호스트 Meta 서명 미들웨어를 이 경로에 걸 필요는 없다.
3. **Twilio 라우트 전용 미들웨어**: `webhooks/twilio` · `webhooks/twilio/status` 에만 붙인 처리(수신거부 키워드
   STOP · START, 통화 동의 응답, 상태 실패 감지 · 알림, 동시성 제한 등)는 Cloud 수신을 타지 않는다. 번호를 돌리기 전에
   같은 처리를 아래 「수신 · 상태 이벤트 훅」(`onInboundMessage` · `onMessageStatus`)에 붙인다. 붙이지 않고 번호를
   돌리면 STOP 이 수신거부로 반영되지 않는다.
4. **모듈 옵션** `whatsappCloud`: `appSecret` · `webhookVerifyToken` (앱 단위), 필요하면 기본 `accessToken`.
5. **채널 설정**: `webhookChannelResolver` · `channelCredentialsResolver` 결과에 **같은 값으로**
   `whatsappProvider: 'meta_cloud'` 와 `whatsappCloud: { phoneNumberId, accessToken? }`.
   수신 경로 식별자는 Twilio 와 같은 `whatsapp:+<숫자>` (비즈니스 번호) 다.
   resolver 결과를 캐시하면 모든 인스턴스의 캐시가 새 값을 받은 뒤에 수신 라우팅을 옮긴다(아래 병행 기간).
6. **미디어** `mediaUploader`: Cloud API 는 수신 미디어를 URL 이 아니라 id 로 준다. 패키지가 내려받아
   바이트를 넘기면 호스트가 저장소에 올리고 URL 을 돌려준다. 없으면 `metadata.mediaId` 만 남는다.
   저장소 키는 `channelMessageId` 로 정해 재전송 때 덮어쓰게 한다. 내려받을 토큰은 `webhookChannelResolver` 결과 →
   `channelCredentialsResolver` 결과 → 모듈 기본값 순으로 찾는다.
7. **템플릿** `whatsappCloudTemplateResolver`: 호스트가 넘기는 템플릿 값(Twilio ContentSid)을
   Cloud API 템플릿(이름 + 언어 + 구성 요소)으로 바꾼다. `cloud:<언어>:<이름>` 으로 넘기면 거치지 않는다.
   Twilio 에서 옮겨 온 템플릿이면 아래 「템플릿 대응」의 `createTwilioMigratedTemplateResolver` 를 넘긴다.
8. Meta 앱 웹훅 콜백을 `https://<호스트>/webhooks/whatsapp-cloud` 로 등록하고 `messages` field 를 구독한다.
   템플릿 상태를 웹훅으로 받으려면 템플릿 field 3개도 구독하고 `onTemplateEvent` 를 등록한다(아래 「템플릿 웹훅 훅」).
   고객의 마케팅 수신 중지 · 재개를 받으려면 `user_preferences` field 도 구독하고 `onUserPreference` 를 등록한다(아래 「마케팅 수신 설정 훅」).

#### 병행 기간 중복 막기

라우팅이 꺼진 번호는 Twilio 와 Cloud API 앱이 같은 메시지를 둘 다 받는다. 수신은 그 번호의
`whatsappProvider` 와 같은 경로로 온 것만 저장하고, 다른 경로로 온 것은 버린다(200 — 다시 오지 않는다).
상태 콜백은 메시지 id 로 찾으므로 경로를 가리지 않는다. 그래서 설정을 먼저 바꾸고, 그 값이 모든 인스턴스에
닿은 뒤에 수신 라우팅을 옮긴다.

#### 템플릿 대응 (Twilio 에서 옮겨 온 템플릿)

`@since 1.13.0` (AXRND-188). 호스트는 지금처럼 ContentSid 를 넘기고, 패키지가 그 채널의 Twilio Content 정의와
Cloud 메시징 계정의 템플릿 목록을 읽어 바꾼다. 서비스 DB 에 대응표를 두지 않는다.

```typescript
import { createTwilioMigratedTemplateResolver } from '@myvenus-summits/omnichannel';

OmnichannelModule.forRootAsync({
  useFactory: (channelConfigs: ChannelConfigService) => ({
    // ...
    whatsappCloudTemplateResolver: createTwilioMigratedTemplateResolver({
      getCredentials: async ({ channelConfigId }) => {
        if (!channelConfigId) return null;
        const creds = await channelConfigs.resolveCredentials(channelConfigId); // channelCredentialsResolver 와 같은 값
        return { twilio: creds.twilio, whatsappCloud: creds.whatsappCloud };
      },
      onMiss: ({ templateId, reason }) => logger.warn(`Cloud 템플릿 대응 없음 ${templateId}: ${reason}`),
    }),
  }),
});
```

- **필요한 값**: 채널의 Twilio 계정(`accountSid` · `authToken`)과 Cloud `accessToken` · `messagingAccountId`(템플릿을
  옮겨 받은 우리 메시징 계정). 하나라도 없으면 `null` — 보내지 않는다.
- **찾는 법**(12-10 실측, MW 계정 67개): Twilio 는 Meta 에 `<심사 이름>_<ContentSid 소문자>` 로 등록한다. 그래서 이름
  꼬리의 ContentSid 로 찾는다. 같은 심사 이름이 여럿이라(실측 28쌍) 심사 이름만으로는 고르지 않는다. 꼬리가 없을 때만
  심사 이름 + 언어가 정확히 같은 것 하나를 쓴다.
- **인자**: Twilio 는 변수 번호를 다시 매긴다. Meta 본문 인자는 Twilio 본문에 변수가 **나온 순서**이고(같은 `{{1}}` 이
  두 번 나오면 두 번 싣는다), URL 버튼 변수는 그 버튼의 인자가 된다. 헤더 미디어는 Twilio 미디어 URL 의 변수를 채워
  `link` 로, 빠른 답장은 Twilio 의 버튼 id 를 `payload` 로 싣는다(버튼 id 분기 유지).
- **보내지 않는 경우**: 만든 인자가 Meta 템플릿 구조와 맞지 않으면(개수 · 헤더 형식 · 버튼 변수) `null` + `onMiss`.
  미디어 · 카드 · 빠른 답장 템플릿과 MD · MV 계정은 아직 실측하지 못했다 — 틀린 문장을 보내는 대신 보내지 않는다.
  옮긴 뒤 `findCloudTemplateForContent` · `buildCloudTemplateFromTwilioContent` 로 계정 전체를 미리 대조할 수 있다.
- **읽기 실패**(네트워크 · 자격증명)는 `null` 이 아니라 예외다 — "대응 없음"과 구분해 다시 시도할 수 있게 한다. 읽어 둔
  목록이 있으면 묵은 목록으로 계속한다. 목록은 계정마다 10분 캐시하고, 캐시에 없는 ContentSid 는 캐시가 1분 넘게 묵었을
  때 한 번 더 읽는다(방금 만든 템플릿).
- Twilio 를 닫기(P5) 전에 호스트의 템플릿 참조를 Cloud 이름(`cloud:<언어>:<이름>`)으로 바꾼다 — 이 resolver 는 Twilio
  Content 정의가 있어야 한다.
- **Cloud 에 직접 만든 템플릿**(`@since 1.19.0`): 호스트 마스터의 `types` 를 정본으로 둔다. 만들 때
  `cloudDraftFromTwilioTypes(types, 샘플 변수)` 의 본문 · 예시 · 헤더 이미지를 `createTemplateManager(...).create` 에 넣고,
  보낼 때 호스트 resolver 가 `cloudDefinitionFromTwilioTypes(types, 이름, 언어, 분류)` 와
  `buildCloudTemplateFromTwilioContent({ types }, 정의, 변수)` 로 인자를 만든다 — 두 함수가 같은 변수 번호 규칙(나온 순서)을
  써서 Meta 목록을 다시 읽지 않는다. 본문 · 이미지 헤더만 받는다.

#### 수신 · 상태 이벤트 훅

`@since 1.12.0` (AXRND-501). Twilio · Cloud API 두 경로에서 **같은 모양**으로 부른다 — Twilio 폼 body 와 Cloud JSON
body 를 호스트가 따로 읽지 않는다.

| 옵션 | 언제 | 넘기는 것 |
|---|---|---|
| `onInboundMessage(event)` | 수신 메시지를 **저장한 뒤**(화면 알림까지 끝난 뒤) | `channel` · `provider` · `channelConfigId` · `clinicId` · `tenantContext` · `businessIdentifier` · `contactIdentifier` · `text` · `buttonPayload` · `buttonText` · 저장된 `message` · `conversation` · `isNewConversation` · `isRetry` |
| `onMessageStatus(event)` | 상태를 반영한 뒤(역행이라 건너뛴 상태는 안 부른다) | `channel` · `provider` · `messageId` · `status` · `errorCode` · `errorMessage` · `errorCategory`(`classifyWhatsAppError`) · `message`(없으면 null) · `businessIdentifier` · `contactIdentifier` · `bizOpaqueCallbackData`(Cloud API 로 보낼 때 실은 값, 없으면 null — 1.20.0) |

- 그 번호의 `whatsappProvider` 경로로 와서 저장된 수신만 부른다. 병행 기간에 다른 경로로 온 같은 메시지는 저장도 훅도 없다.
- **실패하면**: Cloud API · Instagram 은 웹훅이 500 으로 끝나 Meta 가 다시 보낸다. 다시 온 메시지는 저장을 건너뛰고
  **훅만 다시 부른다**(`isRetry: true`). 메시지 metadata 의 `omnichannelInboundHook`(`pending` → `done`)로 판정하므로
  `IMessageRepository.updateMetadata`(병합)가 필요하다 — 없으면 다시 부르지 않는다(시작할 때 경고). Twilio 경로는 다시
  보내지 않으므로 실패를 ERROR 로그로만 남긴다. 상태 훅도 같다(Cloud API 는 같은 상태로 다시 불린다).
- 그래서 같은 메시지 · 상태로 **두 번 이상 불릴 수 있다 — 멱등이어야 한다**.
- 웹훅 응답이 훅을 기다린다. 발송 · 외부 호출처럼 오래 걸리는 일은 큐로 넘긴다. 상태 콜백은 발송량의 몇 배로 오므로
  필요 없는 상태는 맨 앞에서 거른다.
- `bizOpaqueCallbackData`(`@since 1.20.0`, AXRND-506): `WhatsAppCloudAdapter.sendTemplate(to, 템플릿, 변수, 자격증명,
  { bizOpaqueCallbackData })` 로 실은 값이 Cloud 상태(`sent` · `delivered` · `read` 실측 — MM API 포함)에 그대로 돌아온다.
  발송 응답을 받기 전에 끊긴 메시지를 원장 행과 다시 잇는 데 쓴다. 512자를 넘으면 보내지 않는다. **그 WABA 의 `messages` 를
  구독한 앱은 모두 받는다** — 개인정보를 싣지 말고, 다른 환경 · 앱이 보낸 값이 올 수 있으니 자기 값인지 가린다(환경 · 종류 접두).

**Twilio 라우트 미들웨어에서 옮기는 순서**(이전 기간 두 번 처리 막기):

1. 처리 본체(수신거부 반영 · 실패 알림 등)를 서비스 함수로 두고, 훅에서는 `provider === 'meta_cloud'` 일 때만 부른다.
2. 기존 Twilio 미들웨어는 그대로 두되, 채널 설정의 `whatsappProvider` 가 `meta_cloud` 인 번호면 건너뛴다(패키지가
   그 번호의 Twilio 경로 수신을 저장하지 않는 것과 같은 규칙). 그래야 sender 를 지우기 전까지 두 경로로 같은 메시지가
   와도 한 번만 처리된다.
3. Twilio 를 끊으면(A9) 미들웨어를 지우고 훅의 `provider` 조건을 뗀다.

#### 템플릿 웹훅 훅

`@since 1.15.0` (AXRND-188). 템플릿 상태 · 카테고리 · 품질 변화를 `onTemplateEvent(event)` 하나로 받는다. 템플릿 상태를
폴링하던 배치를 줄이는 자리다. 앱 웹훅 구독에 아래 field 를 켜야 온다(같은 콜백 `/webhooks/whatsapp-cloud`).

| `event.type` | Meta field | 넘기는 것(공통: `messagingAccountId` · `templateId` · `templateName` · `language` · `occurredAt`) |
|---|---|---|
| `status` | `message_template_status_update` | `status`(패키지 어휘 — `TemplateReview.status` 와 같은 표) · `providerStatus`(Meta 원문) · `reason`(`NONE` 이면 null) · `category` · `rejection`(형식 오류 거절의 설명 · 권고) · `disabledAt` · `otherInfo`(정지 단계 안내) |
| `category` | `template_category_update` | `phase: 'impending'`(재분류 예고 — `category` = 지금 값, `upcomingCategory` · `upcomingAt` = 바뀔 값 · 시각) · `phase: 'changed'`(`previousCategory` → `category`) |
| `quality` | `message_template_quality_update` | `quality` · `previousQuality`(GREEN · YELLOW · RED · UNKNOWN) |

```typescript
OmnichannelModule.forRootAsync({
  useFactory: (templates: TemplateSyncService) => ({
    // ...
    onTemplateEvent: async (event) => {
      const clinicId = await templates.clinicOfMessagingAccount(event.messagingAccountId);
      if (clinicId === null) return; // 우리 병원 계정이 아니면 무시
      if (event.type === 'status') await templates.markReview(clinicId, event);
      if (event.type === 'category' && event.phase === 'changed') await templates.setCategory(clinicId, event);
    },
  }),
});
```

- **병원은 `messagingAccountId` 로 정한다.** 앱에 구독된 모든 메시징 계정(파트너 공유 포함)의 이벤트가 같은 URL 로 온다.
  템플릿 이름만으로 찾으면 다른 병원의 같은 이름 템플릿을 고친다.
- **실패하면** 웹훅이 500 으로 끝나 Meta 가 같은 요청을 다시 보낸다(최대 7일). 같은 요청의 메시지는 이미 저장돼 있어
  건너뛰고 템플릿 훅만 다시 불린다 — 멱등이어야 한다.
- **순서를 믿지 않는다.** Meta 웹훅은 늦거나 순서가 바뀌어 올 수 있다(문서). 지금 상태로 판단해야 하는 일(발송 막기 ·
  다시 열기)은 `createTemplateManager(account).getReviewStatus` 로 다시 읽는다. 상태가 아니라 사건인 값(`FLAGGED` ·
  `REINSTATED` · `LOCKED` · `LIMIT_EXCEEDED` · `ARCHIVED` · `UNARCHIVED`)은 `status: 'unknown'` 으로 온다.
- `templateId` 는 문자열이다. Meta 는 JSON 숫자로 보내므로 2^53 을 넘으면 본문 파싱에서 자릿수가 깨진다 — 그때는 `null`
  이고(경고 로그) 이름 + 언어로 찾는다.
- 훅을 등록하지 않으면 템플릿 웹훅은 경고 로그만 남기고 200 이다.
- 모양은 Meta 웹훅 참조 문서(12-11)를 따랐다. 실수신 payload 는 호스트 연결(AXRND-190) 때 대조한다.

#### 마케팅 수신 설정 훅

`@since 1.18.0` (AXRND-190). 고객이 WhatsApp 에서 우리 비즈니스의 마케팅 메시지를 끄거나(`stop`) 다시 켤 때(`resume`)
Meta 가 `user_preferences` 웹훅을 보낸다. `onUserPreference(event)` 로 받는다(같은 콜백 `/webhooks/whatsapp-cloud`,
앱 웹훅 구독에 `user_preferences` field 를 켜야 온다).

| 칸 | 값 |
|---|---|
| `messagingAccountId` · `phoneNumberId` · `businessAddress` | 메시징 계정 id(`entry[].id`) · 우리 번호 id · `whatsapp:+<숫자>` |
| `contactIdentifier` | 고객 `whatsapp:+<숫자>`(수신 메시지와 같은 모양). 사용자 이름만 쓰는 고객은 `null` — 그때 `userId`(비즈니스 범위 사용자 id) |
| `preference` · `providerValue` | `stop` · `resume`(문서에 없는 값은 `unknown`) · Meta 원래 값 |
| `category` | 문서상 `marketing_messages` 하나 |
| `occurredAt` | 고객이 바꾼 시각(항목 `timestamp`, 없으면 `entry[].time`) |

- Meta 는 끈 고객에게 마케팅 템플릿을 보내지 않는다 — 요청은 받고 상태 웹훅 `failed` · 131050 으로 돌려준다. 이 훅은 호스트의
  수신거부 기록 · 발송 대상 제외를 Meta 와 맞추는 자리다.
- **실패하면** 웹훅이 500 으로 끝나 같은 요청이 다시 온다 — 멱등이어야 한다. **순서를 믿지 않는다** — 재전송된 옛 `stop` 이
  새 `resume` 뒤에 올 수 있으니 `occurredAt` 으로 최신 선택을 가린다. 오래된 실패는 `inboundQuarantine` 이 있으면
  `kind: 'user_preference'`(`externalId` 없음)로 격리된다.
- 항목이 여럿이면 고객 하나씩 부른다. 로그에는 고객 번호를 싣지 않는다.
- 관심 있음 · 관심 없음 피드백은 이 웹훅을 부르지 않는다. 훅을 등록하지 않으면 경고 로그만 남기고 200 이다.
- 모양은 Meta 웹훅 참조 문서 `user_preferences`(12-11)를 따랐다. 실수신 payload 는 아직 없다.

#### 오류 분류

`classifyWhatsAppError(code)` 가 Twilio(63xxx) · Cloud API(13xxxx) 코드를 같은 분류(`outside_window` ·
`rate_limited` · `marketing_not_delivered` …)로 접는다. 대량 발송 일시정지 판정은
`shouldPauseBulkSend(category)`. 발송 실패 결과(`SendMessageResult.errorCode`)에 코드가 실린다.
Cloud 코드도 Twilio 코드와 같은 칸에 실리므로, Twilio 코드표만 아는 호스트 로직은 이 분류로 바꾼다.

#### 실패 응답

웹훅 실패(서명 401 · 설정 누락 500 · 처리 실패 500 · 검증 403)는 예외를 던지지 않고 상태 코드로만 돌려준다.
호스트 전역 예외 필터 · 오류 알림을 타지 않으므로 요청 body(고객 번호 · 메시지)가 알림에 실리지 않는다.
실패는 패키지 ERROR · WARN 로그로 본다. `POST /webhooks/meta` 도 같다.

#### 수신 영구 실패 격리

`@since 1.16.0` (AXRND-188). WhatsApp Cloud API(`/webhooks/whatsapp-cloud`)와 Instagram(`/webhooks/meta`) 공통.

**늘 그렇다(옵션과 무관)**: 한 요청에 묶인 이벤트는 하나가 실패해도 나머지를 계속 처리하고, 실패가 있으면 끝에 500 으로
끝내 Meta 재전송을 기다린다(이미 처리된 형제는 재전송 때 메시지 id 로 건너뛴다). Instagram 은 묶인 이벤트를 **전부**
처리한다 — 1.15.0 까지는 첫 이벤트만 처리하고 나머지는 200 과 함께 버렸다(Graph 웹훅 문서: 최대 1,000건까지 묶어 보낸다).

**`inboundQuarantine` 를 등록하면**: 처리에 실패한 이벤트가 생긴 지 기준 시간이 지났으면(재전송으로도 안 풀렸으면) 그 이벤트
하나만 `store` 에 넘기고 실패로 세지 않는다 — 다른 실패가 없으면 200.

| 경로 | 기준(`afterMs`) 기본값 | 이유 |
|---|---|---|
| WhatsApp Cloud API | 1시간 | Meta 가 최대 7일 재전송한 뒤 버린다. 잠깐의 장애(배포 · DB 순단)는 재전송으로 넘긴다 |
| Instagram | 10분 | 전달 실패가 1시간 이어지면 Meta 가 앱의 웹훅 구독을 **해제**한다(Messenger 웹훅 문서) — 그 계정의 DM 이 모두 끊긴다. 1시간에 가깝게 올리지 않는다 |

```typescript
OmnichannelModule.forRootAsync({
  useFactory: (quarantine: InboundQuarantineRepository) => ({
    // ...
    inboundQuarantine: {
      // 끝나야(커밋돼야) 200 이 된다. 던지면 격리하지 않은 것으로 보고 500.
      store: (item) => quarantine.upsert(item), // source + externalId 로 덮어쓰기
      // afterMs: { whatsappCloud: 60 * 60_000, instagram: 10 * 60_000 },
    },
  }),
});

// 원인을 고친 배포 뒤(스크립트 · 관리 화면):
for (const row of await quarantine.pending()) {
  try {
    await webhookService.replayQuarantinedEvent({ source: row.source, payload: row.payload });
    await quarantine.markReplayed(row.id);
  } catch (error) {
    // 다시 실패 — 격리 행을 남긴다(replay 는 다시 격리하지 않고 던진다)
  }
}
```

- `QuarantinedInboundEvent`: `source`(`whatsapp_cloud` · `instagram`) · `kind`(`message` · `status_update` · `reaction` · `template`)
  · `externalId`(wamid · Instagram mid · 템플릿 id) · `occurredAt` · `quarantinedAt` · `ageMs` · `error`(숫자열 가림) ·
  `payload`(**그 이벤트 하나만 담은 원래 모양의 웹훅 본문**).
- **`payload` 에 고객 원문(번호 · 본문)이 있다** — 호스트 DB 에만 두고 로그 · 알림에 싣지 않는다. 다 되살린 행은 지운다.
- **알람**: 격리하면 고정 표식 `inbound_event_quarantined`(`INBOUND_QUARANTINE_LOG_MARKER`)로 ERROR 로그를 남긴다
  (`source=… kind=… id=…끝 8자리 ageMin=…`). 호스트 로그 메트릭 필터를 이 문자열로 건다.
- **격리하지 않는 경우**: 기준보다 젊다 · 이벤트 시각(Meta `timestamp`)이 없다(나이를 모른다) · `store` 가 던졌다 → 지금처럼 500.
- **되살리기**(`replayQuarantinedEvent`)는 다시 격리하지 않고 실패를 던진다. 이미 처리된 메시지는 메시지 id 로 건너뛰고,
  수신 훅이 실패했던 메시지는 훅만 다시 부른다(`isRetry: true`) — 같은 행을 두 번 되살려도 안전하다.
- 묶인 요청은 이벤트 수만큼 응답이 늦어진다(순서대로 처리 — 같은 고객의 대화가 둘로 갈리지 않게). Instagram 첫 메시지의
  프로필 조회(최대 5초 × 2)도 응답 경로 위에 있다.

### Instagram DM (Meta)

Meta의 Instagram Messaging API를 사용합니다.

#### 지원 기능

| 기능 | 지원 |
|-----|-----|
| 텍스트 메시지 발송 | ✅ |
| 이미지/미디어 발송 | ✅ |
| 제네릭 템플릿 | ✅ |
| 메시지 상태 추적 | ✅ |
| 읽음 확인 | ✅ |
| Quick Reply | ✅ |

#### Instagram 제약 사항

- **24시간 응답 윈도우**: 고객이 마지막으로 메시지를 보낸 후 24시간 내에만 메시지 발송 가능
- **Human Agent Tag**: 24시간 이후 메시지 발송은 특정 태그 필요 (Meta 승인 필요)
- **Private Reply**: 댓글/스토리 멘션에 대한 DM 발송 가능

#### Instagram 이미지 발송

```typescript
await messageService.sendMessage(conversationId, {
  contentType: 'image',
  contentMediaUrl: 'https://your-cdn.com/image.jpg',
});
```

---

## WebSocket 이벤트

`/omnichannel` 네임스페이스에 연결하여 실시간 업데이트를 수신합니다.

```typescript
import { io } from 'socket.io-client';

const socket = io('http://localhost:3000/omnichannel');

// 특정 대화의 새 메시지
socket.on('conversation:123:message', (data) => {
  console.log('새 메시지:', data.message);
});

// 대화 업데이트 (상태, 담당자 등)
socket.on('conversation:update', (data) => {
  console.log('대화 업데이트:', data);
});

// 새 대화 생성
socket.on('conversation:created', (data) => {
  console.log('새 대화:', data.conversation);
});
```

---

## 커스텀 채널 어댑터

`ChannelAdapter` 인터페이스를 구현하여 LINE, KakaoTalk 등 다른 채널을 추가할 수 있습니다.

```typescript
import { Injectable } from '@nestjs/common';
import {
  ChannelAdapter,
  MessageContent,
  SendMessageResult,
  NormalizedWebhookEvent,
  NormalizedMessage,
  ChannelType,
} from '@myvenus-summits/omnichannel';

@Injectable()
export class LineAdapter implements ChannelAdapter {
  readonly channel: ChannelType = 'line';

  async sendMessage(to: string, content: MessageContent): Promise<SendMessageResult> {
    // LINE Messaging API 구현
    return { success: true, channelMessageId: 'line_msg_id' };
  }

  async sendTemplateMessage(
    to: string,
    templateId: string,
    variables: Record<string, string>,
  ): Promise<SendMessageResult> {
    // LINE Flex Message 구현
    return { success: true, channelMessageId: 'line_template_id' };
  }

  parseWebhookPayload(payload: unknown): NormalizedWebhookEvent | null {
    // LINE webhook 파싱
    return null;
  }

  async fetchMessages(
    conversationId: string,
    options?: { limit?: number; before?: string },
  ): Promise<NormalizedMessage[]> {
    return [];
  }
}
```

---

## 문제 해결 (Troubleshooting)

### 일반적인 문제

#### "conversationRepository is required" 오류

```typescript
// ❌ 잘못된 설정
OmnichannelModule.forRootAsync({
  useFactory: (config) => ({
    twilio: { ... },
    // repositories 누락!
  }),
});

// ✅ 올바른 설정
OmnichannelModule.forRootAsync({
  extraProviders: [TypeOrmConversationRepository, ...],
  useFactory: (config, convRepo, msgRepo, qrRepo) => ({
    repositories: {
      conversationRepository: convRepo,
      messageRepository: msgRepo,
      quickReplyRepository: qrRepo,
    },
    twilio: { ... },
  }),
  inject: [ConfigService, TypeOrmConversationRepository, ...],
});
```

#### Webhook 404 오류

- Webhook URL이 올바르게 설정되었는지 확인
- `enableControllers: true` 설정 확인
- 라우트 프리픽스가 있는 경우 조정

```typescript
// Nest.js 글로벌 프리픽스 설정 시
app.setGlobalPrefix('api', {
  exclude: ['/webhooks/(.*)'],  // webhook 경로 제외
});
```

#### "Twilio client not initialized" 오류

```typescript
// .env 파일 확인
TWILIO_ACCOUNT_SID=ACxxxxxxxxx  // 'AC'로 시작해야 함
TWILIO_AUTH_TOKEN=xxxxx         // 빈 값이 아닌지 확인
```

#### Meta Webhook 검증 실패

```typescript
// 1. Verify Token 일치 확인
META_WEBHOOK_VERIFY_TOKEN=your_custom_token  // Console과 동일해야 함

// 2. HTTPS 필수
https://your-app.com/webhooks/meta  // HTTP는 동작하지 않음

// 3. 응답 형식 확인 (GET 요청에 challenge 값 반환)
```

### 성능 최적화

#### 대화 목록 쿼리 최적화

```typescript
// 인덱스 추가 (PostgreSQL)
CREATE INDEX idx_conv_status_last_msg ON omni_conversations(status, last_message_at DESC);
CREATE INDEX idx_conv_assigned_status ON omni_conversations(assigned_user_id, status);
```

#### WebSocket 연결 풀링

```typescript
// 클라이언트에서 연결 재사용
const socket = io('http://localhost:3000/omnichannel', {
  transports: ['websocket'],
  reconnection: true,
  reconnectionAttempts: 5,
});
```

---

## 마이그레이션 가이드 (v0.x → v1.0)

### 주요 변경사항

1. **TypeORM 엔티티 제거**: `OmnichannelEntities` 더 이상 존재하지 않음
2. **Repository 주입 필수**: 직접 구현한 Repository를 `forRootAsync`에서 주입
3. **인터페이스 기반**: 엔티티와 Repository 모두 인터페이스 구현 필요

### 마이그레이션 순서

#### Step 1: 기존 엔티티 임포트 제거

```typescript
// Before
import { OmnichannelModule, OmnichannelEntities } from '@myvenus-summits/omnichannel';

TypeOrmModule.forRoot({
  entities: [...OmnichannelEntities],  // 제거
});

// After
import { OmnichannelModule } from '@myvenus-summits/omnichannel';
```

#### Step 2: 엔티티 직접 정의

위 [엔티티 정의](#1-엔티티-정의) 섹션 참고

#### Step 3: Repository 구현

위 [Repository 구현](#2-repository-구현) 섹션 참고

#### Step 4: 모듈 설정 업데이트

```typescript
// Before
OmnichannelModule.forRootAsync({
  useFactory: (config) => ({
    twilio: {
      accountSid: config.get('TWILIO_ACCOUNT_SID'),
      authToken: config.get('TWILIO_AUTH_TOKEN'),
    },
  }),
  inject: [ConfigService],
});

// After
OmnichannelModule.forRootAsync({
  imports: [TypeOrmModule.forFeature([...])],
  extraProviders: [
    TypeOrmConversationRepository,
    TypeOrmMessageRepository,
    TypeOrmQuickReplyRepository,
  ],
  useFactory: (config, convRepo, msgRepo, qrRepo) => ({
    repositories: {
      conversationRepository: convRepo,
      messageRepository: msgRepo,
      quickReplyRepository: qrRepo,
    },
    twilio: {
      accountSid: config.get('TWILIO_ACCOUNT_SID'),
      authToken: config.get('TWILIO_AUTH_TOKEN'),
    },
  }),
  inject: [
    ConfigService,
    TypeOrmConversationRepository,
    TypeOrmMessageRepository,
    TypeOrmQuickReplyRepository,
  ],
});
```

#### Step 5: 데이터베이스 스키마 확인

기존 테이블과 새 엔티티의 컬럼명이 일치하는지 확인하고, 필요시 마이그레이션 스크립트 작성

```sql
-- 예: 컬럼명 변경이 필요한 경우
ALTER TABLE omni_conversations 
RENAME COLUMN channel_id TO channel_conversation_id;
```

---

## 개발

```bash
# 설치
npm install

# 빌드
npm run build

# 타입 체크
npm run typecheck

# 테스트
npm test

# 테스트 (watch 모드)
npm run test:watch

# 테스트 커버리지
npm run test:cov
```

---

## 라이선스

UNLICENSED - Proprietary
