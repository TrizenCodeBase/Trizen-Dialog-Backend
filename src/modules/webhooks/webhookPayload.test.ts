import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  extractInboundMessages,
  extractMetaEventId,
  extractMessageStatusUpdates,
  extractMetaWabaIds,
  normalizeMetaStatusErrorCode,
} from './webhookPayload';

describe('extractMetaEventId', () => {
  it('uses the complete raw event so distinct statuses for one WAMID do not collide', () => {
    const sentBody = JSON.stringify({ entry: [{ changes: [{ value: { statuses: [{ id: 'wamid.1', status: 'sent' }] } }] }] });
    const readBody = JSON.stringify({ entry: [{ changes: [{ value: { statuses: [{ id: 'wamid.1', status: 'read' }] } }] }] });

    assert.notEqual(extractMetaEventId(JSON.parse(sentBody), sentBody), extractMetaEventId(JSON.parse(readBody), readBody));
    assert.equal(extractMetaEventId(JSON.parse(sentBody), sentBody), extractMetaEventId({}, sentBody));
  });
});

describe('extractInboundMessages', () => {
  const baseValue = {
    metadata: { phone_number_id: 'phone-1' },
    contacts: [{ wa_id: '15551234567', profile: { name: 'Taylor' } }],
  };

  it('extracts legacy quick replies, context, contacts, and interactive button/list replies', () => {
    const payload = {
      entry: [{
        changes: [{
          field: 'messages',
          value: {
            ...baseValue,
            messages: [
              {
                id: 'wamid.button', from: '15551234567', type: 'button',
                button: { text: 'Interested', payload: 'interest_yes' },
                context: { id: 'wamid.outbound' },
              },
              {
                id: 'wamid.interactive-button', from: '15551234567', type: 'interactive',
                interactive: { type: 'button_reply', button_reply: { id: 'interest_yes', title: 'Interested' } },
              },
              {
                id: 'wamid.list', from: '15551234567', type: 'interactive',
                interactive: { type: 'list_reply', list_reply: { id: 'pricing', title: 'Pricing' } },
              },
              { id: 'wamid.text', from: '15551234567', type: 'text', text: { body: 'Hello' } },
            ],
          },
        }],
      }],
    };

    const messages = extractInboundMessages(payload);
    assert.equal(messages.length, 4);
    assert.equal(messages[0]?.messageType, 'INTERACTIVE');
    assert.equal(messages[0]?.replyType, 'BUTTON');
    assert.equal(messages[0]?.replyTitle, 'Interested');
    assert.equal(messages[0]?.replyPayload, 'interest_yes');
    assert.equal(messages[0]?.contextMetaMessageId, 'wamid.outbound');
    assert.equal(messages[0]?.customerName, 'Taylor');
    assert.equal(messages[1]?.replyType, 'INTERACTIVE_BUTTON');
    assert.equal(messages[2]?.replyType, 'INTERACTIVE_LIST');
    assert.equal(messages[2]?.replyPayload, 'pricing');
    assert.equal(messages[3]?.bodyText, 'Hello');
  });

  it('extracts sending phone number IDs from status updates', () => {
    const updates = extractMessageStatusUpdates({
      entry: [{
        changes: [{
          field: 'messages',
          value: {
            metadata: { phone_number_id: 'phone-1' },
            statuses: [{ id: 'wamid.1', status: 'delivered' }],
          },
        }],
      }],
    });
    assert.equal(updates[0]?.metaPhoneNumberId, 'phone-1');
  });

  it('returns unique WABA ids to reject mixed-account payloads', () => {
    assert.deepEqual(extractMetaWabaIds({ entry: [{ id: 'waba-1' }, { id: 'waba-1' }] }), ['waba-1']);
    assert.deepEqual(extractMetaWabaIds({ entry: [{ id: 'waba-1' }, { id: 'waba-2' }] }), ['waba-1', 'waba-2']);
  });
});

describe('normalizeMetaStatusErrorCode', () => {
  it('stores numeric Meta codes as strings (131049)', () => {
    assert.equal(normalizeMetaStatusErrorCode(131049), '131049');
  });

  it('stores string Meta codes unchanged', () => {
    assert.equal(normalizeMetaStatusErrorCode('131049'), '131049');
  });

  it('returns undefined for empty/invalid codes', () => {
    assert.equal(normalizeMetaStatusErrorCode(undefined), undefined);
    assert.equal(normalizeMetaStatusErrorCode(null), undefined);
    assert.equal(normalizeMetaStatusErrorCode(''), undefined);
    assert.equal(normalizeMetaStatusErrorCode({}), undefined);
  });
});

describe('extractMessageStatusUpdates — Meta error codes', () => {
  function statusPayload(code: unknown) {
    return {
      object: 'whatsapp_business_account',
      entry: [
        {
          id: 'WABA',
          changes: [
            {
              field: 'messages',
              value: {
                statuses: [
                  {
                    id: 'wamid.TEST',
                    status: 'failed',
                    timestamp: '1700000000',
                    recipient_id: '919999999999',
                    errors: [
                      {
                        code,
                        title: 'This message was not delivered to maintain healthy ecosystem engagement.',
                        message:
                          'This message was not delivered to maintain healthy ecosystem engagement.',
                        error_data: {
                          details:
                            'In order to maintain a healthy ecosystem engagement, the message failed to be delivered.',
                        },
                      },
                    ],
                  },
                ],
              },
            },
          ],
        },
      ],
    };
  }

  it('preserves numeric Meta error code 131049 on Message status webhook', () => {
    const updates = extractMessageStatusUpdates(statusPayload(131049));
    assert.equal(updates.length, 1);
    assert.equal(updates[0]?.errorCode, '131049');
    assert.match(String(updates[0]?.errorMessage), /healthy ecosystem engagement/i);
  });

  it('preserves string Meta error code 131049', () => {
    const updates = extractMessageStatusUpdates(statusPayload('131049'));
    assert.equal(updates[0]?.errorCode, '131049');
  });
});
