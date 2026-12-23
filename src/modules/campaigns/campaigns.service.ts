import { CampaignRecipientStatus, CampaignStatus, MessageStatus, Prisma } from '@prisma/client';
import { getPrismaClient } from '../../infrastructure/prisma/client';
import { InternalServerError, NotFoundError, ValidationError } from '../../shared/errors/AppError';
import type {
  CampaignDto,
  CampaignRecipientDto,
  CreateCampaignInput,
  ListCampaignsQuery,
  UpdateCampaignRecipientInput,
} from './campaigns.schemas';

function prisma() {
  const client = getPrismaClient();
  if (!client) {
    throw new InternalServerError('Database not configured', 'DATABASE_NOT_CONFIGURED');
  }
  return client;
}

export async function resolveCampaignRecipientForSend(input: {
  organizationId: string;
  campaignId: string;
  phone: string;
  templateName: string;
  language: string;
  phoneNumberId: string;
}): Promise<string> {
  const recipient = await prisma().campaignRecipient.findFirst({
    where: {
      campaignId: input.campaignId,
      phone: input.phone,
      campaign: {
        organizationId: input.organizationId,
        templateName: input.templateName,
        language: input.language,
        phoneNumberId: input.phoneNumberId,
      },
    },
    select: { id: true },
  });
  if (!recipient) {
    throw new ValidationError('Campaign recipient does not match the requested send');
  }
  return recipient.id;
}

function fromMessageStatus(status: MessageStatus): CampaignRecipientStatus {
  if (status === 'SENT') return 'SENT';
  if (status === 'DELIVERED') return 'DELIVERED';
  if (status === 'READ') return 'READ';
  if (status === 'FAILED') return 'FAILED';
  return 'QUEUED';
}

function toRecipientUi(status: CampaignRecipientStatus): CampaignRecipientDto['status'] {
  return status.toLowerCase() as CampaignRecipientDto['status'];
}

function toRecipientDb(status: CampaignRecipientDto['status']): CampaignRecipientStatus {
  return status.toUpperCase() as CampaignRecipientStatus;
}

function variablesFromJson(value: Prisma.JsonValue | null): Record<string, string> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const out: Record<string, string> = {};
  for (const [key, item] of Object.entries(value)) {
    if (typeof item === 'string') out[key] = item;
  }
  return out;
}

function toDto(
  row: {
    id: string;
    name: string;
    templateName: string;
    language: string;
    phoneNumberId: string | null;
    variables: Prisma.JsonValue | null;
    status: CampaignStatus;
    recipientCount: number;
    queuedCount: number;
    sentCount: number;
    failedCount: number;
    duplicateCount: number;
    createdAt: Date;
    completedAt: Date | null;
    recipients?: { phone: string; variables: Prisma.JsonValue | null; status: CampaignRecipientStatus; messageId: string | null; error: string | null }[];
  },
  includeRecipients: boolean,
): CampaignDto {
  return {
    id: row.id,
    name: row.name,
    templateName: row.templateName,
    language: row.language,
    phoneNumberId: row.phoneNumberId,
    variables: variablesFromJson(row.variables),
    status: row.status === 'COMPLETED' ? 'completed' : row.status === 'STOPPED' ? 'stopped' : 'sending',
    recipientCount: row.recipientCount,
    queuedCount: row.queuedCount,
    sentCount: row.sentCount ?? 0,
    failedCount: row.failedCount,
    duplicateCount: row.duplicateCount,
    createdAt: row.createdAt.toISOString(),
    completedAt: row.completedAt?.toISOString() ?? null,
    ...(includeRecipients && row.recipients
      ? {
          recipients: row.recipients.map((item) => ({
            phone: item.phone,
            variables: variablesFromJson(item.variables) ?? undefined,
            status: toRecipientUi(item.status),
            messageId: item.messageId ?? undefined,
            error: item.error ?? undefined,
          })),
        }
      : {}),
  };
}

async function refreshCounts(campaignId: string) {
  const db = prisma();
  const recipients = await db.campaignRecipient.findMany({
    where: { campaignId },
    select: { status: true },
  });
  const counts = {
    recipientCount: recipients.length,
    queuedCount: 0,
    sentCount: 0,
    failedCount: 0,
    duplicateCount: 0,
    pending: 0,
  };
  for (const row of recipients) {
    if (row.status === 'QUEUED') counts.queuedCount += 1;
    if (row.status === 'SENT' || row.status === 'DELIVERED' || row.status === 'READ') {
      counts.sentCount += 1;
    }
    if (row.status === 'FAILED') counts.failedCount += 1;
    if (row.status === 'DUPLICATE') counts.duplicateCount += 1;
    if (row.status === 'PENDING' || row.status === 'SENDING') counts.pending += 1;
  }
  const existingCampaign = await db.campaign.findUnique({
    where: { id: campaignId },
    select: { status: true },
  });
  const completed = existingCampaign?.status !== 'STOPPED' && counts.pending === 0 && counts.recipientCount > 0;
  return db.campaign.update({
    where: { id: campaignId },
    data: {
      recipientCount: counts.recipientCount,
      queuedCount: counts.queuedCount,
      sentCount: counts.sentCount,
      failedCount: counts.failedCount,
      duplicateCount: counts.duplicateCount,
      status: existingCampaign?.status === 'STOPPED' ? 'STOPPED' : completed ? 'COMPLETED' : 'SENDING',
      completedAt: completed ? new Date() : null,
    },
    include: { recipients: { orderBy: { phone: 'asc' } } },
  });
}

async function syncDeliveryFromMessages(organizationId: string, campaignIds: string[]): Promise<void> {
  if (campaignIds.length === 0) return;
  const db = prisma();
  const recipients = await db.campaignRecipient.findMany({
    where: { campaignId: { in: campaignIds } },
    select: { id: true, campaignId: true, messageId: true, status: true, phone: true },
  });
  const messageIds = recipients
    .map((row) => row.messageId)
    .filter((id): id is string => Boolean(id));

  const messages = messageIds.length
    ? await db.message.findMany({
        where: { organizationId, id: { in: messageIds } },
        select: { id: true, status: true, errorMessage: true, recipientPhone: true, metaTemplateName: true },
      })
    : [];
  const byId = new Map(messages.map((message) => [message.id, message]));
  const touched = new Set<string>();

  for (const recipient of recipients) {
    const message = recipient.messageId ? byId.get(recipient.messageId) : undefined;
    if (!message) continue;
    const next = fromMessageStatus(message.status);
    if (next === recipient.status && recipient.messageId === message.id) continue;
    await db.campaignRecipient.update({
      where: { id: recipient.id },
      data: {
        status: next,
        messageId: message.id,
        error: message.status === 'FAILED' ? message.errorMessage : null,
      },
    });
    touched.add(recipient.campaignId);
  }

  for (const campaignId of touched) {
    await refreshCounts(campaignId);
  }
}

export async function listCampaigns(
  organizationId: string,
  query: ListCampaignsQuery,
): Promise<{ items: CampaignDto[]; total: number; page: number; limit: number }> {
  const db = prisma();
  if (typeof db.campaign?.findMany !== 'function') {
    throw new InternalServerError(
      'Campaign history is not available. Restart the backend after applying migrations.',
      'CAMPAIGN_MODEL_UNAVAILABLE',
    );
  }
  const where: Prisma.CampaignWhereInput = { organizationId };
  if (query.search) {
    where.OR = [
      { name: { contains: query.search, mode: 'insensitive' } },
      { templateName: { contains: query.search, mode: 'insensitive' } },
    ];
  }
  const [rows, idRows] = await Promise.all([
    db.campaign.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip: (query.page - 1) * query.limit,
      take: query.limit,
    }),
    db.campaign.findMany({
      where,
      select: { id: true },
    }),
  ]);
  await syncDeliveryFromMessages(
    organizationId,
    rows.map((row) => row.id),
  );
  const hydrated = await db.campaign.findMany({
    where: { id: { in: rows.map((row) => row.id) } },
    orderBy: { createdAt: 'desc' },
  });
  const order = new Map(rows.map((row, index) => [row.id, index]));
  hydrated.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
  return {
    items: hydrated.map((row) => toDto(row, false)),
    total: idRows.length,
    page: query.page,
    limit: query.limit,
  };
}

export async function getCampaign(organizationId: string, campaignId: string): Promise<CampaignDto> {
  const row = await prisma().campaign.findFirst({
    where: { id: campaignId, organizationId },
    include: { recipients: { orderBy: { phone: 'asc' } } },
  });
  if (!row) {
    throw new NotFoundError('Campaign not found', 'CAMPAIGN_NOT_FOUND');
  }
  await syncDeliveryFromMessages(organizationId, [campaignId]);
  const hydrated = await prisma().campaign.findFirst({
    where: { id: campaignId, organizationId },
    include: { recipients: { orderBy: { phone: 'asc' } } },
  });
  if (!hydrated) {
    throw new NotFoundError('Campaign not found', 'CAMPAIGN_NOT_FOUND');
  }
  return toDto(hydrated, true);
}

export async function createCampaign(
  organizationId: string,
  createdById: string | undefined,
  input: CreateCampaignInput,
): Promise<CampaignDto> {
  const db = prisma();
  const groupIds = [...new Set(input.groupIds ?? [])];
  const groups = groupIds.length
    ? await db.contactGroup.findMany({
        where: { id: { in: groupIds }, organizationId },
        include: { contacts: true },
      })
    : [];
  if (groups.length !== groupIds.length) {
    throw new ValidationError('One or more contact groups are unavailable', {
      errorCode: 'CONTACT_GROUP_NOT_FOUND',
    });
  }

  const recipientVariables = new Map<string, Record<string, string>>();
  for (const group of groups) {
    for (const contact of group.contacts) {
      if (recipientVariables.has(contact.phone)) continue;
      const variables = contact.variables && typeof contact.variables === 'object' && !Array.isArray(contact.variables)
        ? Object.fromEntries(Object.entries(contact.variables).filter(([, value]) => typeof value === 'string')) as Record<string, string>
        : {};
      recipientVariables.set(contact.phone, variables);
    }
  }
  for (const phone of input.recipients ?? []) {
    if (!recipientVariables.has(phone)) {
      recipientVariables.set(phone, input.variables ?? {});
    }
  }

  const uniqueRecipients = [...recipientVariables.entries()].map(([phone, variables]) => ({ phone, variables }));
  if (uniqueRecipients.length === 0) {
    throw new ValidationError('At least one recipient is required');
  }
  if (uniqueRecipients.length > 200) {
    throw new ValidationError('Limit is 200 recipients per campaign');
  }

  const row = await db.campaign.create({
    data: {
      organizationId,
      createdById,
      name: input.name?.trim() || input.templateName,
      templateName: input.templateName,
      language: input.language,
      phoneNumberId: input.phoneNumberId,
      variables: (input.variables ?? undefined) as Prisma.InputJsonValue | undefined,
      recipientCount: uniqueRecipients.length,
      recipients: {
        create: uniqueRecipients.map(({ phone, variables }) => ({
          phone,
          variables: Object.keys(variables).length ? variables as Prisma.InputJsonValue : undefined,
        })),
      },
      ...(groupIds.length ? { groups: { create: groupIds.map((groupId) => ({ groupId })) } } : {}),
    },
    include: { recipients: { orderBy: { phone: 'asc' } } },
  });
  return toDto(row, true);
}

export async function stopCampaign(
  organizationId: string,
  campaignId: string,
): Promise<CampaignDto> {
  const db = prisma();
  const existing = await db.campaign.findFirst({
    where: { id: campaignId, organizationId },
    select: { id: true },
  });
  if (!existing) {
    throw new NotFoundError('Campaign not found', 'CAMPAIGN_NOT_FOUND');
  }

  await db.campaignRecipient.updateMany({
    where: {
      campaignId,
      status: { in: ['PENDING', 'SENDING'] },
    },
    data: { status: 'CANCELLED', error: 'Stopped by admin' },
  });

  const row = await db.campaign.update({
    where: { id: campaignId },
    data: { status: 'STOPPED', completedAt: new Date() },
    include: { recipients: { orderBy: { phone: 'asc' } } },
  });
  return toDto(row, true);
}

export async function updateCampaignRecipient(
  organizationId: string,
  campaignId: string,
  input: UpdateCampaignRecipientInput,
): Promise<CampaignDto> {
  const db = prisma();
  const existing = await db.campaign.findFirst({
    where: { id: campaignId, organizationId },
    select: { id: true },
  });
  if (!existing) {
    throw new NotFoundError('Campaign not found', 'CAMPAIGN_NOT_FOUND');
  }

  const recipient = await db.campaignRecipient.findUnique({
    where: { campaignId_phone: { campaignId, phone: input.phone } },
    select: { id: true, messageId: true },
  });
  if (!recipient) {
    throw new NotFoundError('Campaign recipient not found', 'CAMPAIGN_RECIPIENT_NOT_FOUND');
  }
  if (input.messageId && recipient.messageId !== input.messageId) {
    throw new ValidationError('Campaign recipient message link is managed by the send operation');
  }

  await db.campaignRecipient.update({
    where: { id: recipient.id },
    data: {
      status: toRecipientDb(input.status),
      error: input.error,
    },
  });

  const row = await refreshCounts(campaignId);
  return toDto(row, true);
}
