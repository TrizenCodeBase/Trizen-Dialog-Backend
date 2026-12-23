import { Router } from 'express';
import { asyncHandler } from '../../middleware/errorHandler';
import { jwtAuth } from '../../middleware/jwtAuth';
import { validate } from '../../middleware/validate';
import {
  metaWebhookDiagnosticsHandler,
  metaWebhookReceiveHandler,
  metaWebhookVerifyHandler,
} from './webhooks.handlers';
import { webhookDiagnosticsQuerySchema } from './webhooks.schemas';

export function createMetaWebhookRouter(): Router {
  const router = Router();

  router.get(
    '/diagnostics',
    jwtAuth,
    validate(webhookDiagnosticsQuerySchema, 'query'),
    asyncHandler(metaWebhookDiagnosticsHandler),
  );
  router.get('/', asyncHandler(metaWebhookVerifyHandler));
  router.post('/', asyncHandler(metaWebhookReceiveHandler));

  return router;
}
