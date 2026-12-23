import logger from '../../infrastructure/logging/logger';
import {
  createInboundMessageFromWebhook,
  updateMessageFromStatusWebhook,
  type MessageStatus,
} from '../messages/messages.repository';
import { buildMessagePreview, upsertConversationForInbound } from '../conversations/conversations.repository';
import {
  mapMessageStatusToWebhookEvent,
  scheduleOutboundWebhook,
} from '../outboundWebhooks';
import { applyTemplateWebhookStatus, mapTemplateWebhookEvent } from '../templates/template.orchestrator';
import { mapMetaQualityRating } from '../whatsapp/whatsapp.meta';
import {
  associateCampaignResponse,
  findCampaignResponseContext,
  findConfiguredReplyCategory,
  reconcileCampaignResponsesForOutboundMessage,
} from '../campaigns/campaignResponses.repository';
import { classifyInboundResponse } from './responseClassification';
import {
  findPhoneNumberWithOrganizationByMetaId,
  updatePhoneNumberFromQualityWebhook,
} from '../whatsapp/whatsapp.repository';
import {
  extractInboundMessages,
  extractMessageStatusUpdates,
  extractPhoneQualityUpdates,
  extractTemplateStatusUpdates,
} from './webhookPayload';
import {
  markWebhookEventFailed,
  markWebhookEventProcessed,
  markWebhookEventProcessing,
  requireWebhookEventById,
} from './webhooks.repository';
import type { MessageType } from '@prisma/client';

function mapMetaDeliveryStatus(status: string): MessageStatus | null {
  switch (status.toLowerCase()) {
    case 'sent':
      return 'SENT';
    case 'delivered':
      return 'DELIVERED';
    case 'read':
      return 'READ';
    case 'failed':
      return 'FAILED';
    default:
      return null;
  }
}

function mapInboundMessageType(messageType: string): MessageType {
  switch (messageType) {
    case 'TEXT':
    case 'IMAGE':
    case 'VIDEO':
    case 'DOCUMENT':
    case 'AUDIO':
    case 'INTERACTIVE':
    case 'UNKNOWN':
      return messageType;
    default:
      return 'UNKNOWN';
  }
}

export async function processWebhookEvent(webhookEventId: string): Promise<void> {
  const claimed = await markWebhookEventProcessing(webhookEventId);
  if (!claimed) {
    return;
  }

  const event = await requireWebhookEventById(webhookEventId);
  let linkedCorrelationId = event.correlationId;
  const organizationId = event.organizationId;

  try {
    const payload = event.payload;

    for (const statusUpdate of extractMessageStatusUpdates(payload)) {
      const mappedStatus = mapMetaDeliveryStatus(statusUpdate.status);
      if (!mappedStatus) {
        continue;
      }

      if (!statusUpdate.metaPhoneNumberId) {
        logger.warn('Message status webhook missing phone number ownership metadata', {
          webhookEventId,
          metaMessageId: statusUpdate.id,
        });
        continue;
      }

      const statusPhone = await findPhoneNumberWithOrganizationByMetaId(
        statusUpdate.metaPhoneNumberId,
      );
      if (
        !statusPhone ||
        statusPhone.organizationId !== organizationId ||
        statusPhone.metaWabaId !== event.metaWabaId
      ) {
        logger.warn('Message status webhook sender ownership mismatch', {
          webhookEventId,
          metaMessageId: statusUpdate.id,
          metaPhoneNumberId: statusUpdate.metaPhoneNumberId,
        });
        continue;
      }

      const timestampSeconds = statusUpdate.timestamp
        ? Number.parseInt(statusUpdate.timestamp, 10)
        : undefined;

      const result = await updateMessageFromStatusWebhook({
        metaMessageId: statusUpdate.id,
        expectedPhoneNumberId: statusPhone.phoneNumberId,
        status: mappedStatus,
        timestampSeconds: Number.isFinite(timestampSeconds) ? timestampSeconds : undefined,
        errorCode: statusUpdate.errorCode,
        errorMessage: statusUpdate.errorMessage,
        pricingCategory: statusUpdate.pricingCategory,
        pricingModel: statusUpdate.pricingModel,
        billable: statusUpdate.billable,
        metaConversationId: statusUpdate.metaConversationId,
        rawStatusPayload: {
          id: statusUpdate.id,
          status: statusUpdate.status,
          timestamp: statusUpdate.timestamp,
          recipient_id: statusUpdate.recipientId,
        },
      });

      await reconcileCampaignResponsesForOutboundMessage({
        organizationId: statusPhone.organizationId,
        phoneNumberId: statusPhone.phoneNumberId,
        metaMessageId: statusUpdate.id,
      });

      if (result?.correlationId) {
        linkedCorrelationId = result.correlationId;
      }

      if (result) {
        const webhookEvent = mapMessageStatusToWebhookEvent(result.status);
        if (webhookEvent) {
          void scheduleOutboundWebhook({
            organizationId: result.organizationId,
            messageId: result.messageId,
            event: webhookEvent,
          });
        }
      }
    }

    for (const inbound of extractInboundMessages(payload)) {
      const phone = await findPhoneNumberWithOrganizationByMetaId(inbound.metaPhoneNumberId);
      if (!phone) {
        logger.warn('Inbound message webhook skipped — phone number not found', {
          metaPhoneNumberId: inbound.metaPhoneNumberId,
          metaMessageId: inbound.metaMessageId,
        });
        continue;
      }
      if (phone.organizationId !== organizationId || phone.metaWabaId !== event.metaWabaId) {
        logger.warn('Inbound message webhook sender ownership mismatch', {
          webhookEventId,
          metaPhoneNumberId: inbound.metaPhoneNumberId,
          metaMessageId: inbound.metaMessageId,
        });
        continue;
      }

      const inboundMessageType = mapInboundMessageType(inbound.messageType);
      const timestampSeconds = inbound.timestamp
        ? Number.parseInt(inbound.timestamp, 10)
        : Number.NaN;
      const occurredAt = Number.isFinite(timestampSeconds)
        ? new Date(timestampSeconds * 1000)
        : new Date();
      const context = await findCampaignResponseContext({
        organizationId: phone.organizationId,
        phoneNumberId: phone.phoneNumberId,
        customerPhone: inbound.customerPhone,
        contextMetaMessageId: inbound.contextMetaMessageId,
      });
      const configuredCategory = await findConfiguredReplyCategory({
        organizationId: phone.organizationId,
        context,
        payload: inbound.replyPayload,
      });
      const responseCategory = classifyInboundResponse({
        payload: inbound.replyPayload,
        buttonText: inbound.replyTitle,
        bodyText: inbound.bodyText,
        configuredCategory,
      });

      const created = await createInboundMessageFromWebhook({
        organizationId: phone.organizationId,
        phoneNumberId: phone.phoneNumberId,
        metaMessageId: inbound.metaMessageId,
        customerPhone: inbound.customerPhone,
        messageType: inboundMessageType,
        bodyText: inbound.bodyText,
        contactName: inbound.customerName,
        contextMetaMessageId: inbound.contextMetaMessageId,
        replyType: inbound.replyType,
        replyPayload: inbound.replyPayload,
        responseCategory,
        occurredAt,
        rawPayload: inbound.rawPayload,
      });

      await associateCampaignResponse({
        inboundMessageId: created.messageId,
        organizationId: phone.organizationId,
        phoneNumberId: phone.phoneNumberId,
        customerPhone: created.normalizedCustomerPhone,
        contextMetaMessageId: inbound.contextMetaMessageId,
      });

      // Only touch the conversation aggregate on a genuinely new message — a Meta webhook
      // redelivery of the same metaMessageId must not double-increment unreadCount.
      if (created.created) {
        await upsertConversationForInbound({
          organizationId: phone.organizationId,
          phoneNumberId: phone.phoneNumberId,
          contactPhone: created.normalizedCustomerPhone,
          occurredAt,
          preview: buildMessagePreview({
            type: inboundMessageType,
            bodyText: inbound.bodyText,
          }),
        });
      }
    }

    for (const qualityUpdate of extractPhoneQualityUpdates(payload)) {
      const qualityPhone = await findPhoneNumberWithOrganizationByMetaId(
        qualityUpdate.metaPhoneNumberId,
      );
      if (
        !qualityPhone ||
        qualityPhone.organizationId !== organizationId ||
        qualityPhone.metaWabaId !== event.metaWabaId
      ) {
        logger.warn('Phone quality webhook ownership mismatch', {
          webhookEventId,
          metaPhoneNumberId: qualityUpdate.metaPhoneNumberId,
        });
        continue;
      }
      await updatePhoneNumberFromQualityWebhook({
        metaPhoneNumberId: qualityUpdate.metaPhoneNumberId,
        qualityRating: qualityUpdate.qualityRating
          ? mapMetaQualityRating(qualityUpdate.qualityRating)
          : undefined,
        messagingTier: qualityUpdate.messagingTier ?? null,
      });
    }

    if (organizationId) {
      for (const templateUpdate of extractTemplateStatusUpdates(payload)) {
        const metaStatus = mapTemplateWebhookEvent(templateUpdate.event);
        if (metaStatus === 'UNKNOWN') {
          logger.info('Ignoring unmapped template webhook event', {
            event: templateUpdate.event,
            metaTemplateId: templateUpdate.metaTemplateId,
            metaTemplateName: templateUpdate.metaTemplateName,
          });
          continue;
        }

        await applyTemplateWebhookStatus({
          organizationId,
          metaWabaId: event.metaWabaId ?? '',
          metaTemplateId: templateUpdate.metaTemplateId,
          metaTemplateName: templateUpdate.metaTemplateName,
          language: templateUpdate.language,
          metaStatus,
          rejectionReason: templateUpdate.rejectionReason ?? undefined,
          rawWebhookPayload: templateUpdate.rawValue,
          correlationId: linkedCorrelationId ?? undefined,
        });
      }
    }

    await markWebhookEventProcessed(webhookEventId, linkedCorrelationId);

    logger.info('Webhook event processed', {
      webhookEventId,
      correlationId: linkedCorrelationId,
      eventType: event.eventType,
    });
  } catch (error) {
    const errorType = error instanceof Error ? error.name : 'UnknownError';
    await markWebhookEventFailed(webhookEventId, errorType);
    logger.error('Webhook event processing failed', {
      webhookEventId,
      correlationId: event.correlationId,
      errorType,
    });
    throw error;
  }
}
