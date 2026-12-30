import { Injectable, Logger } from '@nestjs/common';
import Twilio from 'twilio';
import type { TwilioConfig } from '../interfaces/omnichannel-options.interface';
import type { ApprovalStatus } from '../interfaces/master-template.interface';
import { TWILIO_CONTENT_PAGE_SIZE, twilioText } from '../providers/template-manager/twilio-template-manager';

export interface TwilioContentItem {
  sid: string;
  name: string;
  language: string;
  variables: Record<string, unknown>;
  types: Record<string, unknown>;
  body: string;
  dateUpdated: Date;
  approvalStatus?: string;
  category?: string;
  rejectionReason?: string;
}

export interface CreateTwilioContentData {
  friendlyName: string;
  language: string;
  body: string;
  types?: Record<string, unknown>;
  variables?: Record<string, unknown>;
}

@Injectable()
export class TwilioContentClient {
  private readonly logger = new Logger(TwilioContentClient.name);
  private readonly clients = new Map<string, ReturnType<typeof Twilio>>();

  private getClient(config: TwilioConfig) {
    const key = `${config.accountSid}:${config.authToken}`;
    let client = this.clients.get(key);
    if (!client) {
      client = Twilio(config.accountSid, config.authToken);
      this.clients.set(key, client);
    }
    return client;
  }

  private extractBody(types: Record<string, unknown>): string {
    if (!types) return '';
    for (const value of Object.values(types)) {
      if (value && typeof value === 'object' && 'body' in value) {
        return (value as { body: string }).body;
      }
    }
    return '';
  }

  async listApproved(
    config: TwilioConfig,
    search?: string,
  ): Promise<TwilioContentItem[]> {
    const client = this.getClient(config);
    const contents = await client.content.v2.contents.list({
      channelEligibility: ['whatsapp:approved'],
      limit: 200,
    });

    const templates: TwilioContentItem[] = contents.map((c) => ({
      sid: c.sid,
      name: twilioText(c.friendlyName),
      language: c.language,
      variables: c.variables as Record<string, unknown>,
      types: c.types as Record<string, unknown>,
      body: this.extractBody(c.types as Record<string, unknown>),
      dateUpdated: c.dateUpdated,
    }));

    if (search) {
      const lower = search.toLowerCase();
      return templates.filter(
        (t) =>
          t.name.toLowerCase().includes(lower) ||
          t.body.toLowerCase().includes(lower),
      );
    }

    return templates;
  }

  async listAll(
    config: TwilioConfig,
    search?: string,
  ): Promise<TwilioContentItem[]> {
    const client = this.getClient(config);
    const results = await (client.content.v2 as any).contentAndApprovals.list({
      pageSize: TWILIO_CONTENT_PAGE_SIZE,
    });

    const templates: TwilioContentItem[] = results.map((r: any) => {
      const approval = r.approvalRequests?.whatsapp ?? r.approvalRequests;
      return {
        sid: r.sid ?? r.contentSid,
        name: twilioText(r.friendlyName),
        language: r.language,
        variables: (r.variables ?? {}) as Record<string, unknown>,
        types: (r.types ?? {}) as Record<string, unknown>,
        body: this.extractBody((r.types ?? {}) as Record<string, unknown>),
        dateUpdated: r.dateUpdated,
        approvalStatus: approval?.status,
        category: approval?.category,
        rejectionReason: approval?.rejection_reason ?? approval?.rejectionReason,
      };
    });

    if (search) {
      const lower = search.toLowerCase();
      return templates.filter(
        (t) =>
          t.name.toLowerCase().includes(lower) ||
          t.body.toLowerCase().includes(lower),
      );
    }

    return templates;
  }

  async getOne(sid: string, config: TwilioConfig): Promise<TwilioContentItem> {
    const client = this.getClient(config);
    const content = await client.content.v1.contents.get(sid).fetch();

    return {
      sid: content.sid,
      name: twilioText(content.friendlyName),
      language: content.language,
      variables: content.variables as Record<string, unknown>,
      types: content.types as Record<string, unknown>,
      body: this.extractBody(content.types as Record<string, unknown>),
      dateUpdated: content.dateUpdated,
    };
  }

  async create(
    data: CreateTwilioContentData,
    config: TwilioConfig,
  ): Promise<TwilioContentItem> {
    const client = this.getClient(config);
    const types = data.types ?? { 'twilio/text': { body: data.body } };
    const content = await client.content.v1.contents.create({
      friendly_name: data.friendlyName,
      language: data.language,
      variables: data.variables ?? {},
      types,
    } as any);

    return {
      sid: content.sid,
      name: twilioText(content.friendlyName),
      language: content.language,
      variables: content.variables as Record<string, unknown>,
      types: content.types as Record<string, unknown>,
      body: this.extractBody(content.types as Record<string, unknown>),
      dateUpdated: content.dateUpdated,
    };
  }

  async submitApproval(
    sid: string,
    data: { name: string; category: string },
    config: TwilioConfig,
  ): Promise<void> {
    const client = this.getClient(config);
    const contentContext = client.content.v1.contents(sid) as any;
    if (contentContext.approvalCreate?.create) {
      await contentContext.approvalCreate.create({
        name: data.name,
        category: data.category,
      });
    } else {
      await contentContext.approvalRequests.create({
        name: data.name,
        category: data.category,
      });
    }
  }

  async getApprovalStatus(
    sid: string,
    config: TwilioConfig,
  ): Promise<{
    status: ApprovalStatus;
    category?: string;
    rejectionReason?: string;
  }> {
    try {
      // Twilio SDK 대신 REST API 직접 호출 (SDK 파싱 이슈 회피)
      const url = `https://content.twilio.com/v1/Content/${sid}/ApprovalRequests`;
      const auth = Buffer.from(`${config.accountSid}:${config.authToken}`).toString('base64');
      const resp = await fetch(url, {
        headers: { Authorization: `Basic ${auth}` },
      });

      if (!resp.ok) {
        if (resp.status === 404) {
          return { status: 'unsubmitted' as ApprovalStatus };
        }
        throw new Error(`Twilio API error: ${resp.status}`);
      }

      const data = await resp.json() as any;
      const approval = data.whatsapp ?? {};

      return {
        status: (approval.status ?? 'draft') as ApprovalStatus,
        category: approval.category,
        rejectionReason: approval.rejection_reason ?? approval.rejectionReason,
      };
    } catch (error: any) {
      if (error?.status === 404 || error?.code === 20404) {
        return { status: 'unsubmitted' as ApprovalStatus };
      }
      throw error;
    }
  }

  async delete(sid: string, config: TwilioConfig): Promise<void> {
    const client = this.getClient(config);
    await client.content.v1.contents(sid).remove();
  }
}
