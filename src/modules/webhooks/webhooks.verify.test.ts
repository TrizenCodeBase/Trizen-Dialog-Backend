/// <reference path="../../shared/types/express.d.ts" />

import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { after, describe, it } from 'node:test';
import { createApp } from '../../app';
import { resetEnvCacheForTests } from '../../config/env';
import { AppError } from '../../shared/errors/AppError';
import { verifyMetaWebhookSubscription } from './webhooks.service';

const originalVerifyToken = process.env.META_WEBHOOK_VERIFY_TOKEN;

function setGlobalVerifyToken(value?: string): void {
  if (value === undefined) {
    delete process.env.META_WEBHOOK_VERIFY_TOKEN;
  } else {
    process.env.META_WEBHOOK_VERIFY_TOKEN = value;
  }
  resetEnvCacheForTests();
}

async function assertForbidden(promise: Promise<unknown>): Promise<void> {
  await assert.rejects(promise, (error: unknown) => {
    assert.ok(error instanceof AppError);
    assert.equal(error.statusCode, 403);
    return true;
  });
}

after(() => {
  if (originalVerifyToken === undefined) {
    delete process.env.META_WEBHOOK_VERIFY_TOKEN;
  } else {
    process.env.META_WEBHOOK_VERIFY_TOKEN = originalVerifyToken;
  }
  resetEnvCacheForTests();
});

describe('Meta webhook verification', () => {
  it('accepts a correctly configured global token and returns the raw challenge', async () => {
    setGlobalVerifyToken(' global-token ');
    const challenge = '123456789';

    const result = await verifyMetaWebhookSubscription(
      { mode: 'subscribe', token: ' global-token ', challenge },
      { accountTokenMatches: async () => false },
    );

    assert.equal(result, challenge);
  });

  it('accepts a matching account-level token when the global token is unset', async () => {
    setGlobalVerifyToken();

    const result = await verifyMetaWebhookSubscription(
      { mode: 'subscribe', token: 'account-token', challenge: 'challenge-value' },
      { accountTokenMatches: async (token) => token === 'account-token' },
    );

    assert.equal(result, 'challenge-value');
  });

  it('rejects an incorrect token', async () => {
    setGlobalVerifyToken('global-token');
    await assertForbidden(
      verifyMetaWebhookSubscription(
        { mode: 'subscribe', token: 'wrong-token', challenge: 'challenge-value' },
        { accountTokenMatches: async () => false },
      ),
    );
  });

  it('rejects a missing token without looking up an account token', async () => {
    setGlobalVerifyToken('global-token');
    let accountLookupCalled = false;

    await assertForbidden(
      verifyMetaWebhookSubscription(
        { mode: 'subscribe', challenge: 'challenge-value' },
        {
          accountTokenMatches: async () => {
            accountLookupCalled = true;
            return false;
          },
        },
      ),
    );

    assert.equal(accountLookupCalled, false);
  });

  it('rejects an invalid mode', async () => {
    setGlobalVerifyToken('global-token');
    await assertForbidden(
      verifyMetaWebhookSubscription(
        { mode: 'unsubscribe', token: 'global-token', challenge: 'challenge-value' },
        { accountTokenMatches: async () => false },
      ),
    );
  });

  it('rejects a missing challenge', async () => {
    setGlobalVerifyToken('global-token');
    await assertForbidden(
      verifyMetaWebhookSubscription(
        { mode: 'subscribe', token: 'global-token' },
        { accountTokenMatches: async () => false },
      ),
    );
  });

  it('rejects when neither global nor account token is configured', async () => {
    setGlobalVerifyToken('   ');
    await assertForbidden(
      verifyMetaWebhookSubscription(
        { mode: 'subscribe', token: 'any-token', challenge: 'challenge-value' },
        { accountTokenMatches: async () => false },
      ),
    );
  });

  it('serves both public webhook routes with the same verification behavior', async () => {
    setGlobalVerifyToken('route-test-token');
    const server = createApp().listen(0, '127.0.0.1');
    await once(server, 'listening');

    try {
      const address = server.address() as AddressInfo;
      const paths = ['/api/v1/webhooks/meta', '/api/meta/whatsapp/webhook'];
      for (const path of paths) {
        const url = new URL(`http://127.0.0.1:${address.port}${path}`);
        url.searchParams.set('hub.mode', 'subscribe');
        url.searchParams.set('hub.verify_token', 'route-test-token');
        url.searchParams.set('hub.challenge', '123456789');

        const response = await fetch(url);
        assert.equal(response.status, 200);
        assert.equal(await response.text(), '123456789');

        const missingTokenUrl = new URL(`http://127.0.0.1:${address.port}${path}`);
        missingTokenUrl.searchParams.set('hub.mode', 'subscribe');
        missingTokenUrl.searchParams.set('hub.challenge', '123456789');
        const rejectedResponse = await fetch(missingTokenUrl);
        assert.equal(rejectedResponse.status, 403);
      }
    } finally {
      await new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
    }
  });
});
