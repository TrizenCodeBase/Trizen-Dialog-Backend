import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  shouldApplyWebhookMessageStatus,
  shouldApplyWebhookMessageUpdate,
} from './messages.repository';

describe('shouldApplyWebhookMessageStatus', () => {
  it('allows progression sent → delivered → read', () => {
    assert.equal(shouldApplyWebhookMessageStatus('SENT', 'DELIVERED'), true);
    assert.equal(shouldApplyWebhookMessageStatus('DELIVERED', 'READ'), true);
  });

  describe('shouldApplyWebhookMessageUpdate', () => {
    it('ignores status events that arrive out of timestamp order', () => {
      assert.equal(
        shouldApplyWebhookMessageUpdate({
          currentStatus: 'DELIVERED',
          nextStatus: 'SENT',
          currentUpdatedAt: new Date('2026-01-02T00:00:00Z'),
          eventTime: new Date('2026-01-01T23:59:59Z'),
        }),
        false,
      );
      assert.equal(
        shouldApplyWebhookMessageUpdate({
          currentStatus: 'SENT',
          nextStatus: 'DELIVERED',
          currentUpdatedAt: new Date('2026-01-01T00:00:00Z'),
          eventTime: new Date('2026-01-02T00:00:00Z'),
        }),
        true,
      );
    });
  });

  it('allows failed from any non-failed status', () => {
    assert.equal(shouldApplyWebhookMessageStatus('SENT', 'FAILED'), true);
    assert.equal(shouldApplyWebhookMessageStatus('DELIVERED', 'FAILED'), true);
  });

  it('blocks late sent from overwriting failed/delivered/read', () => {
    assert.equal(shouldApplyWebhookMessageStatus('FAILED', 'SENT'), false);
    assert.equal(shouldApplyWebhookMessageStatus('DELIVERED', 'SENT'), false);
    assert.equal(shouldApplyWebhookMessageStatus('READ', 'SENT'), false);
  });
});
