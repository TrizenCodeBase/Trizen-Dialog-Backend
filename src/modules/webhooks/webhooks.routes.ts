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

  router.use((req, _res, next) => {
    if (req.path === '/' || req.path === '') {
      console.info(
        '[META_WEBHOOK_ROUTE_REACHED]',
        JSON.stringify({
          marker: '[META_WEBHOOK_ROUTE_REACHED]',
          method: req.method,
          path: req.baseUrl,
          timestamp: new Date().toISOString(),
        }),
      );
    }
    next();
  });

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
