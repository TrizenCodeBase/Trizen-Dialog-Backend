import type { CampaignResponseCategory } from '@prisma/client';
import { getPrismaClient } from '../../infrastructure/prisma/client';
import { InternalServerError, NotFoundError } from '../../shared/errors/AppError';
import type {
  CampaignResponseAnalyticsDto,
  CampaignResponseDto,
  CampaignResponsesQuery,
  CampaignReplyMappingInput,
} from './campaigns.schemas';

export type CampaignResponseContext = {
  outboundMessageId: string;
  campaignId: string;
  campaignRecipientId: string;
  templateName: string;
  language: string;
};

function prisma() {
  const client = getPrismaClient();
  if (!client) {
    throw new InternalServerError('Database not configured', 'DATABASE_NOT_CONFIGURED');
  }
  return client;
}

function normalizePhone(phone: string): string {
  return phone.replace(/\D/g, '');
}

export async function findCampaignResponseContext(input: {
  organizationId: string;
  phoneNumberId: string;
  customerPhone: string;
  contextMetaMessageId?: string;
}): Promise<CampaignResponseContext | null> {
  if (!input.contextMetaMessageId) {
    return null;
  }

  const outbound = await prisma().message.findUnique({
    where: { metaMessageId: input.contextMetaMessageId },
    select: {
      id: true,
      organizationId: true,
      phoneNumberId: true,
      recipientPhone: true,
      direction: true,
    },
  });
  if (
    !outbound ||
    outbound.organizationId !== input.organizationId ||
    outbound.phoneNumberId !== input.phoneNumberId ||
    outbound.direction !== 'OUTBOUND' ||
    normalizePhone(outbound.recipientPhone) !== normalizePhone(input.customerPhone)
  ) {
    return null;
  }

  const recipient = await prisma().campaignRecipient.findFirst({
    where: {
      messageId: outbound.id,
      phone: input.customerPhone,
      campaign: {
        organizationId: input.organizationId,
        phoneNumberId: input.phoneNumberId,
      },
    },
    select: {
      id: true,
      campaign: { select: { id: true, templateName: true, language: true } },
    },
  });
  if (!recipient) {
    return null;
  }

  return {
    outboundMessageId: outbound.id,
    campaignId: recipient.campaign.id,
    campaignRecipientId: recipient.id,
    templateName: recipient.campaign.templateName,
    language: recipient.campaign.language,
  };
}

export async function findConfiguredReplyCategory(input: {
  organizationId: string;
  context: CampaignResponseContext | null;
  payload?: string;
}): Promise<CampaignResponseCategory | undefined> {
  if (!input.context || !input.payload) {
    return undefined;
  }
  const mapping = await prisma().campaignReplyMapping.findUnique({
    where: {
      organizationId_templateName_language_payload: {
        organizationId: input.organizationId,
        templateName: input.context.templateName,
        language: input.context.language,
        payload: input.payload,
      },
    },
    select: { category: true },
  });
  return mapping?.category;
}

export async function associateCampaignResponse(input: {
  inboundMessageId: string;
  organizationId: string;
  phoneNumberId: string;
  customerPhone: string;
  contextMetaMessageId?: string;
}): Promise<void> {
  const db = prisma();
  const context = await findCampaignResponseContext(input);
  if (!context) {
    return;
  }

  const inbound = await db.message.findFirst({
    where: {
      id: input.inboundMessageId,
      organizationId: input.organizationId,
      phoneNumberId: input.phoneNumberId,
      direction: 'INBOUND',
    },
    select: {
      id: true,
      responseCategory: true,
      replyType: true,
      replyPayload: true,
      bodyText: true,
      occurredAt: true,
      contextMetaMessageId: true,
    },
  });
  if (!inbound) {
    return;
  }

  const configuredCategory = await findConfiguredReplyCategory({
    organizationId: input.organizationId,
    context,
    payload: inbound.replyPayload ?? undefined,
  });
  const category = configuredCategory ?? inbound.responseCategory ?? 'UNCLASSIFIED';
  if (configuredCategory && configuredCategory !== inbound.responseCategory) {
    await db.message.update({
      where: { id: inbound.id },
      data: { responseCategory: configuredCategory },
    });
  }

  await db.campaignResponse.upsert({
    where: { inboundMessageId: inbound.id },
    create: {
      organizationId: input.organizationId,
      campaignId: context.campaignId,
      campaignRecipientId: context.campaignRecipientId,
      inboundMessageId: inbound.id,
      outboundMessageId: context.outboundMessageId,
      contextMetaMessageId: inbound.contextMetaMessageId,
      category,
      replyType: inbound.replyType,
      replyPayload: inbound.replyPayload,
      replyText: inbound.bodyText,
      receivedAt: inbound.occurredAt,
    },
    update: {
      category,
      replyType: inbound.replyType,
      replyPayload: inbound.replyPayload,
      replyText: inbound.bodyText,
      receivedAt: inbound.occurredAt,
      outboundMessageId: context.outboundMessageId,
    },
  });
}

export async function reconcileCampaignResponsesForOutboundMessage(input: {
  organizationId: string;
  phoneNumberId: string;
  metaMessageId: string;
}): Promise<void> {
  const pending = await prisma().message.findMany({
    where: {
      organizationId: input.organizationId,
      phoneNumberId: input.phoneNumberId,
      direction: 'INBOUND',
      contextMetaMessageId: input.metaMessageId,
      inboundCampaignResponse: null,
    },
    select: { id: true, recipientPhone: true, contextMetaMessageId: true },
  });
  for (const inbound of pending) {
    await associateCampaignResponse({
      inboundMessageId: inbound.id,
      organizationId: input.organizationId,
      phoneNumberId: input.phoneNumberId,
      customerPhone: inbound.recipientPhone,
      contextMetaMessageId: inbound.contextMetaMessageId ?? undefined,
    });
  }
}

export async function listCampaignResponses(input: {
  organizationId: string;
  campaignId: string;
  query: CampaignResponsesQuery;
}): Promise<{
  items: CampaignResponseDto[];
  total: number;
  page: number;
  limit: number;
  analytics: CampaignResponseAnalyticsDto;
}> {
  const db = prisma();
  const campaign = await db.campaign.findFirst({
    where: { id: input.campaignId, organizationId: input.organizationId },
    select: { id: true },
  });
  if (!campaign) {
    throw new NotFoundError('Campaign not found', 'CAMPAIGN_NOT_FOUND');
  }

  const baseWhere = {
    organizationId: input.organizationId,
    campaignId: input.campaignId,
  };
  const filteredWhere = {
    ...baseWhere,
    ...(input.query.category ? { category: input.query.category } : {}),
    ...(input.query.phone
      ? { campaignRecipient: { phone: { contains: normalizePhone(input.query.phone) } } }
      : {}),
  };
  const [rows, total, totalIncomingMessages, latestByRecipient, deliveredRecipients] =
    await Promise.all([
      db.campaignResponse.findMany({
        where: filteredWhere,
        orderBy: [{ receivedAt: 'desc' }, { createdAt: 'desc' }],
        skip: (input.query.page - 1) * input.query.limit,
        take: input.query.limit,
        include: {
          campaignRecipient: { select: { phone: true } },
          inboundMessage: { select: { contactName: true } },
        },
      }),
      db.campaignResponse.count({ where: filteredWhere }),
      db.campaignResponse.count({ where: baseWhere }),
      db.campaignResponse.findMany({
        where: baseWhere,
        orderBy: [{ receivedAt: 'desc' }, { createdAt: 'desc' }],
        distinct: ['campaignRecipientId'],
        select: {
          campaignRecipientId: true,
          category: true,
          receivedAt: true,
          campaignRecipient: { select: { phone: true } },
        },
      }),
      db.campaignRecipient.findMany({
        where: { campaignId: input.campaignId, messageId: { not: null } },
        select: { messageId: true },
      }),
    ]);

  const latest = latestByRecipient[0];
  const latestResponse: CampaignResponseAnalyticsDto['latestResponse'] = latest
    ? {
        phone: latest.campaignRecipient.phone,
        category: latest.category,
        receivedAt: latest.receivedAt.toISOString(),
      }
    : null;
  const repliedCustomers = latestByRecipient.length;
  const outboundMessageIds = deliveredRecipients
    .map((row) => row.messageId)
    .filter((messageId): messageId is string => Boolean(messageId));
  const deliveredRecipientCount = outboundMessageIds.length
    ? await db.message.count({
        where: {
          organizationId: input.organizationId,
          id: { in: outboundMessageIds },
          direction: 'OUTBOUND',
          status: { in: ['DELIVERED', 'READ'] },
        },
      })
    : 0;
  const analytics: CampaignResponseAnalyticsDto = {
    totalCustomersReplied: repliedCustomers,
    totalIncomingMessages,
    interestedCustomers: latestByRecipient.filter((row) => row.category === 'INTERESTED').length,
    notInterestedCustomers: latestByRecipient.filter((row) => row.category === 'NOT_INTERESTED').length,
    followUpRequested: latestByRecipient.filter((row) => row.category === 'CONTACT_REQUESTED').length,
    deliveredRecipients: deliveredRecipientCount,
    responseRate:
      deliveredRecipientCount > 0
        ? Math.round((repliedCustomers / deliveredRecipientCount) * 1000) / 10
        : null,
    latestResponse,
  };

  return {
    items: rows.map((row) => ({
      id: row.id,
      phone: row.campaignRecipient.phone,
      contactName: row.inboundMessage.contactName,
      category: row.category,
      replyType: row.replyType,
      replyPayload: row.replyPayload,
      replyText: row.replyText,
      receivedAt: row.receivedAt.toISOString(),
    })),
    total,
    page: input.query.page,
    limit: input.query.limit,
    analytics,
  };
}

export async function listCampaignReplyMappings(input: {
  organizationId: string;
  campaignId: string;
}) {
  const campaign = await prisma().campaign.findFirst({
    where: { id: input.campaignId, organizationId: input.organizationId },
    select: { templateName: true, language: true },
  });
  if (!campaign) {
    throw new NotFoundError('Campaign not found', 'CAMPAIGN_NOT_FOUND');
  }
  return prisma().campaignReplyMapping.findMany({
    where: {
      organizationId: input.organizationId,
      templateName: campaign.templateName,
      language: campaign.language,
    },
    orderBy: { payload: 'asc' },
    select: { payload: true, replyText: true, category: true },
  });
}

export async function upsertCampaignReplyMapping(input: {
  organizationId: string;
  campaignId: string;
  mapping: CampaignReplyMappingInput;
}) {
  const campaign = await prisma().campaign.findFirst({
    where: { id: input.campaignId, organizationId: input.organizationId },
    select: { templateName: true, language: true },
  });
  if (!campaign) {
    throw new NotFoundError('Campaign not found', 'CAMPAIGN_NOT_FOUND');
  }
  return prisma().campaignReplyMapping.upsert({
    where: {
      organizationId_templateName_language_payload: {
        organizationId: input.organizationId,
        templateName: campaign.templateName,
        language: campaign.language,
        payload: input.mapping.payload,
      },
    },
    create: {
      organizationId: input.organizationId,
      templateName: campaign.templateName,
      language: campaign.language,
      payload: input.mapping.payload,
      replyText: input.mapping.replyText ?? null,
      category: input.mapping.category,
    },
    update: {
      replyText: input.mapping.replyText ?? null,
      category: input.mapping.category,
    },
    select: { payload: true, replyText: true, category: true },
  });
}
