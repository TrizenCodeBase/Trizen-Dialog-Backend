import { z } from 'zod';
import type { CampaignResponseCategory } from '@prisma/client';

export const listCampaignsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  search: z.string().trim().max(80).optional(),
});

export const createCampaignSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  templateName: z.string().trim().min(1).max(512),
  language: z.string().trim().min(2).max(16),
  phoneNumberId: z.string().uuid().optional(),
  variables: z.record(z.string()).optional(),
  recipients: z.array(z.string().regex(/^\d{10,15}$/)).max(200).optional().default([]),
  groupIds: z.array(z.string().uuid()).max(50).optional().default([]),
}).superRefine((value, ctx) => {
  if ((value.recipients?.length ?? 0) === 0 && (value.groupIds?.length ?? 0) === 0) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Select at least one recipient source' });
  }
});

export const updateCampaignRecipientSchema = z.object({
  phone: z.string().regex(/^\d{10,15}$/),
  status: z.enum([
    'pending',
    'sending',
    'queued',
    'sent',
    'delivered',
    'read',
    'failed',
    'duplicate',
    'cancelled',
  ]),
  messageId: z.string().trim().min(1).max(80).optional(),
  error: z.string().trim().max(500).optional(),
});

export const campaignResponsesQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  category: z.enum([
    'INTERESTED',
    'NOT_INTERESTED',
    'CONTACT_REQUESTED',
    'PRICING_INQUIRY',
    'GENERAL_REPLY',
    'UNCLASSIFIED',
  ]).optional(),
  phone: z
    .string()
    .trim()
    .regex(/^[+\d\s().-]{4,20}$/)
    .refine((value) => value.replace(/\D/g, '').length >= 4)
    .optional(),
});

export const campaignReplyMappingInputSchema = z.object({
  payload: z.string().trim().min(1).max(200),
  category: z.enum([
    'INTERESTED',
    'NOT_INTERESTED',
    'CONTACT_REQUESTED',
    'PRICING_INQUIRY',
    'GENERAL_REPLY',
    'UNCLASSIFIED',
  ]),
  replyText: z.string().trim().max(200).nullable().optional(),
});

export type ListCampaignsQuery = z.infer<typeof listCampaignsQuerySchema>;
export type CreateCampaignInput = z.infer<typeof createCampaignSchema>;
export type UpdateCampaignRecipientInput = z.infer<typeof updateCampaignRecipientSchema>;
export type CampaignResponsesQuery = z.infer<typeof campaignResponsesQuerySchema>;
export type CampaignReplyMappingInput = z.infer<typeof campaignReplyMappingInputSchema>;

export type CampaignResponseDto = {
  id: string;
  phone: string;
  contactName: string | null;
  category: CampaignResponseCategory;
  replyType: string | null;
  replyPayload: string | null;
  replyText: string | null;
  receivedAt: string;
};

export type CampaignResponseAnalyticsDto = {
  totalCustomersReplied: number;
  totalIncomingMessages: number;
  interestedCustomers: number;
  notInterestedCustomers: number;
  followUpRequested: number;
  deliveredRecipients: number;
  responseRate: number | null;
  latestResponse: {
    phone: string;
    category: CampaignResponseDto['category'];
    receivedAt: string;
  } | null;
};

export type CampaignRecipientDto = {
  phone: string;
  variables?: Record<string, string>;
  status: UpdateCampaignRecipientInput['status'];
  messageId?: string;
  error?: string;
};

export type CampaignDto = {
  id: string;
  name: string;
  templateName: string;
  language: string;
  phoneNumberId: string | null;
  variables: Record<string, string> | null;
  status: 'sending' | 'completed' | 'stopped';
  recipientCount: number;
  queuedCount: number;
  sentCount: number;
  failedCount: number;
  duplicateCount: number;
  createdAt: string;
  completedAt: string | null;
  recipients?: CampaignRecipientDto[];
};
