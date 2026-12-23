import type { CampaignResponseCategory } from '@prisma/client';

const payloadCategories: Record<string, CampaignResponseCategory> = {
  yes: 'INTERESTED',
  interested: 'INTERESTED',
  interest_yes: 'INTERESTED',
  not_interested: 'NOT_INTERESTED',
  interest_no: 'NOT_INTERESTED',
  no_thanks: 'NOT_INTERESTED',
  contact_me: 'CONTACT_REQUESTED',
  callback: 'CONTACT_REQUESTED',
  follow_up: 'CONTACT_REQUESTED',
  pricing: 'PRICING_INQUIRY',
  price: 'PRICING_INQUIRY',
};

function normalize(value: string): string {
  return value.trim().toLowerCase().replace(/[\s-]+/g, '_').replace(/[^\p{L}\p{N}_]/gu, '');
}

export function classifyInboundResponse(input: {
  payload?: string;
  buttonText?: string;
  bodyText?: string;
  configuredCategory?: CampaignResponseCategory;
}): CampaignResponseCategory {
  if (input.configuredCategory) {
    return input.configuredCategory;
  }

  const payload = input.payload ? normalize(input.payload) : '';
  if (payloadCategories[payload]) {
    return payloadCategories[payload];
  }

  const text = `${input.buttonText ?? ''} ${input.bodyText ?? ''}`
    .trim()
    .toLowerCase()
    .replace(/[’']/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ');

  if (
    /\b(?:not|never)\s+(?:(?:really|very|particularly|at all|that)\s+)?interested\b/.test(text) ||
    /\b(no thanks|dont want|do not want|not now)\b/.test(text)
  ) {
    return 'NOT_INTERESTED';
  }
  if (/\b(call me|contact me|please call|call back|callback|follow up|speak to me)\b/.test(text)) {
    return 'CONTACT_REQUESTED';
  }
  if (/\b(price|pricing|cost|quote|quotation|how much)\b/.test(text)) {
    return 'PRICING_INQUIRY';
  }
  if (/\b(interested|yes|tell me more|im in|i am in)\b/.test(text)) {
    return 'INTERESTED';
  }
  return text ? 'GENERAL_REPLY' : 'UNCLASSIFIED';
}
