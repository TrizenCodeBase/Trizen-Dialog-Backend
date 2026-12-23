import { validateEnv } from '../../config/env';
import { decryptField } from '../../infrastructure/encryption/fieldCrypto';
import { enqueueWebhookIngest } from '../../infrastructure/queues/queues';
import { isQueueInfrastructureConfigured } from '../../infrastructure/queues/connection';
import logger from '../../infrastructure/logging/logger';
import {
  ForbiddenError,
  UnauthorizedError,
  ValidationError,
} from '../../shared/errors/AppError';
import {
  findWhatsAppAccountByMetaWabaId,
  findWhatsAppAccountByWebhookVerifyToken,
} from '../whatsapp/whatsapp.repository';
import { processWebhookEvent } from './webhook.orchestrator';
import {
  detectWebhookEventType,
  extractMetaEventId,
  extractMetaWabaId,
  extractMetaWabaIds,
  parseWebhookPayload,
} from './webhookPayload';
import { verifyMetaWebhookSignature } from './webhookSignature';
import { insertWebhookEvent } from './webhooks.repository';

export type MetaWebhookVerifyQuery = {
  mode?: string;
  token?: string;
  challenge?: string;
};

export type MetaWebhookVerificationOptions = {
  correlationId?: string;
  accountTokenMatches?: (token: string) => Promise<boolean>;
};

function logWebhookVerification(input: {
  correlationId?: string;
  modeValid: boolean;
  globalVerifyTokenConfigured: boolean;
  receivedTokenPresent: boolean;
  challengePresent: boolean;
  globalTokenMatched: boolean;
  accountTokenMatched: boolean;
  verificationSuccessful: boolean;
  reason: string;
}): void {
  const { correlationId, ...diagnostics } = input;
  const metadata = {
    correlationId,
    webhookVerificationRequested: true,
    ...diagnostics,
  };
  if (input.verificationSuccessful) {
    logger.info('Meta webhook verification succeeded', metadata);
  } else {
    logger.warn('Meta webhook verification rejected', metadata);
  }
}

export async function verifyMetaWebhookSubscription(
  query: MetaWebhookVerifyQuery,
  options: MetaWebhookVerificationOptions = {},
): Promise<string> {
  const mode = query.mode?.trim() ?? '';
  const receivedToken = query.token ?? '';
  const token = receivedToken.trim();
  const challenge = query.challenge;
  const envToken = validateEnv().META_WEBHOOK_VERIFY_TOKEN?.trim() ?? '';
  const diagnostics = {
    correlationId: options.correlationId,
    modeValid: mode === 'subscribe',
    globalVerifyTokenConfigured: envToken.length > 0,
    receivedTokenPresent: token.length > 0,
    challengePresent: typeof challenge === 'string' && challenge.trim().length > 0,
    globalTokenMatched: false,
    accountTokenMatched: false,
    verificationSuccessful: false,
  };

  const reject = (reason: string): never => {
    logWebhookVerification({ ...diagnostics, verificationSuccessful: false, reason });
    throw new ForbiddenError('Webhook verification failed', 'WEBHOOK_VERIFY_FAILED');
  };

  if (!diagnostics.modeValid) {
    return reject('INVALID_MODE');
  }
  if (!diagnostics.receivedTokenPresent) {
    return reject('MISSING_VERIFY_TOKEN');
  }
  if (!diagnostics.challengePresent || typeof challenge !== 'string') {
    return reject('MISSING_CHALLENGE');
  }

  diagnostics.globalTokenMatched =
    diagnostics.globalVerifyTokenConfigured && token === envToken;
  if (diagnostics.globalTokenMatched) {
    logWebhookVerification({
      ...diagnostics,
      verificationSuccessful: true,
      reason: 'GLOBAL_TOKEN_MATCH',
    });
    return challenge;
  }

  const accountTokenMatches =
    options.accountTokenMatches ?? findWhatsAppAccountByWebhookVerifyToken;
  try {
    diagnostics.accountTokenMatched = await accountTokenMatches(receivedToken);
    if (!diagnostics.accountTokenMatched && receivedToken !== token) {
      diagnostics.accountTokenMatched = await accountTokenMatches(token);
    }
  } catch {
    logWebhookVerification({
      ...diagnostics,
      verificationSuccessful: false,
      reason: 'ACCOUNT_TOKEN_LOOKUP_FAILED',
    });
    throw new Error('Webhook verification could not be completed');
  }

  if (diagnostics.accountTokenMatched) {
    logWebhookVerification({
      ...diagnostics,
      verificationSuccessful: true,
      reason: 'ACCOUNT_TOKEN_MATCH',
    });
    return challenge;
  }

  return reject('TOKEN_MISMATCH');
}

export async function ingestMetaWebhook(input: {
  rawBody: string;
  signatureHeader?: string;
  correlationId?: string;
}): Promise<void> {
  if (!input.rawBody) {
    throw new ValidationError('Empty webhook body');
  }

  let payload: unknown;
  try {
    payload = parseWebhookPayload(input.rawBody);
  } catch {
    throw new ValidationError('Invalid JSON webhook body');
  }

  const metaWabaId = extractMetaWabaId(payload);
  if (!metaWabaId) {
    throw new ValidationError('Unable to resolve Meta WABA id from webhook payload');
  }
  const metaWabaIds = extractMetaWabaIds(payload);
  if (metaWabaIds.length !== 1) {
    throw new ValidationError('A Meta webhook request must contain events for one WABA');
  }

  const account = await findWhatsAppAccountByMetaWabaId(metaWabaId);
  if (!account) {
    throw new UnauthorizedError('Unknown WhatsApp business account', 'UNKNOWN_WABA');
  }

  const appSecret = decryptField(account.appSecretEnc);
  if (
    !verifyMetaWebhookSignature(input.rawBody, input.signatureHeader, appSecret)
  ) {
    throw new UnauthorizedError('Invalid webhook signature', 'INVALID_WEBHOOK_SIGNATURE');
  }

  logger.info('Meta webhook received', {
    correlationId: input.correlationId,
    metaWabaId,
    eventType: detectWebhookEventType(payload),
    environment: validateEnv().NODE_ENV,
  });

  const metaEventId = extractMetaEventId(payload, input.rawBody);
  const eventType = detectWebhookEventType(payload);

  const { event, isDuplicate } = await insertWebhookEvent({
    organizationId: account.organizationId,
    metaWabaId,
    metaEventId,
    correlationId: input.correlationId,
    eventType,
    payload: payload as object,
  });

  if (isDuplicate && event.status === 'PROCESSED') {
    logger.info('Duplicate webhook already accepted', {
      correlationId: input.correlationId,
      metaEventId,
      webhookEventId: event.id,
      status: event.status,
    });
    return;
  }

  if (isQueueInfrastructureConfigured()) {
    try {
      await enqueueWebhookIngest({
        webhookEventId: event.id,
        correlationId: input.correlationId,
        attemptNumber: event.attemptCount,
      });
      return;
    } catch (error) {
      logger.warn('Webhook queue unavailable; processing persisted event inline', {
        correlationId: input.correlationId,
        webhookEventId: event.id,
        error: error instanceof Error ? error.message : 'Queue enqueue failed',
      });
    }
  }

  await processWebhookEvent(event.id);
}
