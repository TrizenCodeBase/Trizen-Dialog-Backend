import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { classifyInboundResponse } from './responseClassification';

describe('classifyInboundResponse', () => {
  it('uses exact payload mappings before text classification', () => {
    assert.equal(
      classifyInboundResponse({ payload: 'interest_yes', bodyText: 'Not interested' }),
      'INTERESTED',
    );
    assert.equal(
      classifyInboundResponse({ payload: 'campaign_follow_up', configuredCategory: 'CONTACT_REQUESTED' }),
      'CONTACT_REQUESTED',
    );
  });

  it('checks negative intent before positive keywords', () => {
    assert.equal(classifyInboundResponse({ bodyText: 'I am not interested' }), 'NOT_INTERESTED');
    assert.equal(classifyInboundResponse({ bodyText: 'Not interested, thank you' }), 'NOT_INTERESTED');
    assert.equal(classifyInboundResponse({ bodyText: 'I am not really interested' }), 'NOT_INTERESTED');
  });

  it('classifies follow-up and pricing requests before generic interest', () => {
    assert.equal(classifyInboundResponse({ bodyText: 'Please call me, I am interested' }), 'CONTACT_REQUESTED');
    assert.equal(classifyInboundResponse({ bodyText: 'I am interested in pricing' }), 'PRICING_INQUIRY');
    assert.equal(classifyInboundResponse({ bodyText: 'I am interested' }), 'INTERESTED');
    assert.equal(classifyInboundResponse({ bodyText: 'Hello' }), 'GENERAL_REPLY');
    assert.equal(classifyInboundResponse({}), 'UNCLASSIFIED');
  });
});
