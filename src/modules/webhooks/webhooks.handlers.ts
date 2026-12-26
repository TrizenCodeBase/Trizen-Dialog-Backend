import { Request, Response } from 'express';
import { AppError } from '../../shared/errors/AppError';
import logger from '../../infrastructure/logging/logger';
import { ingestMetaWebhook, verifyMetaWebhookSubscription } from './webhooks.service';
import { getValidated } from '../../middleware/validate';
import { AppResponse } from '../../shared/responses/AppResponse';
import { getWebhookDiagnostics } from './webhooks.repository';
import type { WebhookDiagnosticsQuery } from './webhooks.schemas';

export async function metaWebhookDiagnosticsHandler(req: Request, res: Response): Promise<void> {
  const auth = req.auth;
  if (!auth || auth.type !== 'jwt') {
    throw new AppError('Authentication required', 'UNAUTHORIZED', 401);
  }

  const query = getValidated<WebhookDiagnosticsQuery>(req, 'query');
  const diagnostics = await getWebhookDiagnostics(auth.organizationId, query);
  AppResponse.success(res, 'Meta webhook diagnostics retrieved', diagnostics);
}

export async function metaWebhookVerifyHandler(req: Request, res: Response): Promise<void> {
  console.info(
    '[META_WEBHOOK_HANDLER_REACHED]',
    JSON.stringify({
      marker: '[META_WEBHOOK_HANDLER_REACHED]',
      modeParameterPresent: typeof req.query['hub.mode'] === 'string',
      verifyTokenParameterPresent: typeof req.query['hub.verify_token'] === 'string',
      challengeParameterPresent: typeof req.query['hub.challenge'] === 'string',
    }),
  );

  try {
    const challenge = await verifyMetaWebhookSubscription({
      mode: typeof req.query['hub.mode'] === 'string' ? req.query['hub.mode'] : undefined,
      token: typeof req.query['hub.verify_token'] === 'string' ? req.query['hub.verify_token'] : undefined,
      challenge:
        typeof req.query['hub.challenge'] === 'string' ? req.query['hub.challenge'] : undefined,
    }, {
      correlationId: req.correlationId,
    });
    res.status(200).send(challenge);
  } catch (error) {
    if (error instanceof AppError) {
      res.sendStatus(error.statusCode);
      return;
    }
    logger.error('Meta webhook verification could not be completed', {
      correlationId: req.correlationId,
      reason: 'INTERNAL_VERIFICATION_ERROR',
    });
    res.sendStatus(503);
  }
}

export async function metaWebhookReceiveHandler(req: Request, res: Response): Promise<void> {
  const rawBody = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : '';

  try {
    await ingestMetaWebhook({
      rawBody,
      signatureHeader:
        typeof req.headers['x-hub-signature-256'] === 'string'
          ? req.headers['x-hub-signature-256']
          : undefined,
      correlationId: req.correlationId,
    });
  } catch (error) {
    const statusCode =
      error instanceof AppError && error.statusCode < 500 ? error.statusCode : 503;
    logger.error('Meta webhook was not durably accepted', {
      correlationId: req.correlationId,
      errorType: error instanceof Error ? error.name : 'UnknownError',
      statusCode,
    });
    res.status(statusCode).send(statusCode === 503 ? 'TEMPORARY_FAILURE' : 'INVALID_WEBHOOK');
    return;
  }

  res.status(200).send('EVENT_RECEIVED');
}
