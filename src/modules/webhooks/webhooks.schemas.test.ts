import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { webhookDiagnosticsQuerySchema } from './webhooks.schemas';

describe('webhookDiagnosticsQuerySchema', () => {
  it('defaults to the last 24 hours and accepts an optional phone filter', () => {
    assert.deepEqual(webhookDiagnosticsQuerySchema.parse({}), { hours: 24 });
    assert.deepEqual(
      webhookDiagnosticsQuerySchema.parse({ hours: '2', phone: '+91 76598 81776' }),
      { hours: 2, phone: '+91 76598 81776' },
    );
  });

  it('rejects invalid time windows and malformed phone filters', () => {
    assert.equal(webhookDiagnosticsQuerySchema.safeParse({ hours: '169' }).success, false);
    assert.equal(webhookDiagnosticsQuerySchema.safeParse({ phone: '12ab' }).success, false);
  });
});
