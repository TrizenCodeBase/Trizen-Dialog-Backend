import { Router } from 'express';
import { asyncHandler } from '../../middleware/errorHandler';
import { jwtAuth } from '../../middleware/jwtAuth';
import { requireMessagesWrite } from '../../middleware/requireMessagesWrite';
import { validate } from '../../middleware/validate';
import {
  createCampaignSchema,
  listCampaignsQuerySchema,
  updateCampaignRecipientSchema,
  campaignResponsesQuerySchema,
  campaignReplyMappingInputSchema,
} from './campaigns.schemas';
import {
  createCampaignHandler,
  getCampaignHandler,
  listCampaignResponsesHandler,
  listCampaignReplyMappingsHandler,
  upsertCampaignReplyMappingHandler,
  listCampaignsHandler,
  updateCampaignRecipientHandler,
  stopCampaignHandler,
} from './campaigns.handlers';

export function createCampaignsRouter(): Router {
  const router = Router();
  router.use(jwtAuth);

  router.get('/', validate(listCampaignsQuerySchema, 'query'), asyncHandler(listCampaignsHandler));
  router.post(
    '/',
    requireMessagesWrite,
    validate(createCampaignSchema),
    asyncHandler(createCampaignHandler),
  );
  router.get(
    '/:id/responses',
    validate(campaignResponsesQuerySchema, 'query'),
    asyncHandler(listCampaignResponsesHandler),
  );
  router.get('/:id/reply-mappings', asyncHandler(listCampaignReplyMappingsHandler));
  router.put(
    '/:id/reply-mappings',
    requireMessagesWrite,
    validate(campaignReplyMappingInputSchema),
    asyncHandler(upsertCampaignReplyMappingHandler),
  );
  router.get('/:id', asyncHandler(getCampaignHandler));
  router.patch('/:id/stop', requireMessagesWrite, asyncHandler(stopCampaignHandler));
  router.patch(
    '/:id/recipients',
    requireMessagesWrite,
    validate(updateCampaignRecipientSchema),
    asyncHandler(updateCampaignRecipientHandler),
  );

  return router;
}
