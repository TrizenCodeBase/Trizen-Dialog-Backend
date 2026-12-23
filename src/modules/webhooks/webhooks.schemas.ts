import { z } from 'zod';

export const webhookDiagnosticsQuerySchema = z.object({
  hours: z.coerce.number().int().min(1).max(168).default(24),
  phone: z
    .string()
    .trim()
    .regex(/^[+\d\s().-]{4,20}$/)
    .refine((value) => value.replace(/\D/g, '').length >= 4)
    .optional(),
});

export type WebhookDiagnosticsQuery = z.infer<typeof webhookDiagnosticsQuerySchema>;

export type WebhookEventType =
  | 'MESSAGES'
  | 'MESSAGE_TEMPLATE_STATUS_UPDATE'
  | 'PHONE_NUMBER_QUALITY_UPDATE'
  | 'UNKNOWN';

export type WebhookEventStatus =
  | 'RECEIVED'
  | 'PROCESSING'
  | 'PROCESSED'
  | 'FAILED';

export type WebhookIngestJobData = {
  webhookEventId: string;
  correlationId?: string;
  attemptNumber?: number;
};

export type WebhookEventDto = {
  id: string;
  organizationId: string | null;
  metaWabaId: string | null;
  metaEventId: string | null;
  correlationId: string | null;
  eventType: WebhookEventType;
  status: WebhookEventStatus;
  attemptCount: number;
  errorMessage: string | null;
  receivedAt: string;
  processedAt: string | null;
};
