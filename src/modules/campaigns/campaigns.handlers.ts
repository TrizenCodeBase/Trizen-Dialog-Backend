import { Request, Response } from 'express';
import { AppResponse } from '../../shared/responses/AppResponse';
import { getValidated } from '../../middleware/validate';
import type {
  CreateCampaignInput,
  CampaignResponsesQuery,
  CampaignReplyMappingInput,
  ListCampaignsQuery,
  UpdateCampaignRecipientInput,
} from './campaigns.schemas';
import {
  createCampaign,
  getCampaign,
  listCampaigns,
  updateCampaignRecipient,
  stopCampaign,
} from './campaigns.service';
import {
  listCampaignReplyMappings,
  listCampaignResponses,
  upsertCampaignReplyMapping,
} from './campaignResponses.repository';

function requireJwt(req: Request): { organizationId: string; userId: string } {
  const auth = req.auth;
  if (!auth || auth.type !== 'jwt') {
    throw new Error('JWT context missing after auth middleware');
  }
  return { organizationId: auth.organizationId, userId: auth.userId };
}

export async function listCampaignsHandler(req: Request, res: Response): Promise<void> {
  const { organizationId } = requireJwt(req);
  const query = getValidated<ListCampaignsQuery>(req, 'query');
  const result = await listCampaigns(organizationId, query);
  AppResponse.paginated(res, 'Campaigns retrieved', result.items, {
    page: result.page,
    limit: result.limit,
    total: result.total,
    totalPages: Math.max(1, Math.ceil(result.total / result.limit)),
  });
}

export async function getCampaignHandler(req: Request, res: Response): Promise<void> {
  const { organizationId } = requireJwt(req);
  const campaign = await getCampaign(organizationId, req.params.id);
  AppResponse.success(res, 'Campaign retrieved', campaign);
}

export async function listCampaignResponsesHandler(req: Request, res: Response): Promise<void> {
  const { organizationId } = requireJwt(req);
  const query = getValidated<CampaignResponsesQuery>(req, 'query');
  const result = await listCampaignResponses({
    organizationId,
    campaignId: req.params.id,
    query,
  });
  AppResponse.success(res, 'Campaign responses retrieved', result);
}

export async function listCampaignReplyMappingsHandler(req: Request, res: Response): Promise<void> {
  const { organizationId } = requireJwt(req);
  const mappings = await listCampaignReplyMappings({
    organizationId,
    campaignId: req.params.id,
  });
  AppResponse.success(res, 'Campaign reply mappings retrieved', mappings);
}

export async function upsertCampaignReplyMappingHandler(req: Request, res: Response): Promise<void> {
  const { organizationId } = requireJwt(req);
  const mapping = getValidated<CampaignReplyMappingInput>(req, 'body');
  const result = await upsertCampaignReplyMapping({
    organizationId,
    campaignId: req.params.id,
    mapping,
  });
  AppResponse.updated(res, 'Campaign reply mapping saved', result);
}

export async function createCampaignHandler(req: Request, res: Response): Promise<void> {
  const { organizationId, userId } = requireJwt(req);
  const body = getValidated<CreateCampaignInput>(req, 'body');
  const campaign = await createCampaign(organizationId, userId, body);
  AppResponse.created(res, 'Campaign created', campaign);
}

export async function stopCampaignHandler(req: Request, res: Response): Promise<void> {
  const { organizationId } = requireJwt(req);
  const campaign = await stopCampaign(organizationId, req.params.id);
  AppResponse.updated(res, 'Campaign stopped', campaign);
}

export async function updateCampaignRecipientHandler(req: Request, res: Response): Promise<void> {
  const { organizationId } = requireJwt(req);
  const body = getValidated<UpdateCampaignRecipientInput>(req, 'body');
  const campaign = await updateCampaignRecipient(organizationId, req.params.id, body);
  AppResponse.updated(res, 'Campaign recipient updated', campaign);
}
