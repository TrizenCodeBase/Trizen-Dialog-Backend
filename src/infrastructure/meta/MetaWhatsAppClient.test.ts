import assert from 'node:assert/strict';
import { it } from 'node:test';
import { MetaWhatsAppClient } from './MetaWhatsAppClient';

it('retries template creation after Meta reports a concurrent English deletion', async () => {
  const originalFetch = globalThis.fetch;
  const originalSetTimeout = globalThis.setTimeout;
  let attempts = 0;

  globalThis.fetch = async () => {
    attempts += 1;
    if (attempts === 1) {
      return new Response(
        JSON.stringify({
          error: {
            message: 'Template content is being deleted',
            code: 100,
            error_subcode: 2388023,
          },
        }),
        { status: 400 },
      );
    }

    return new Response(JSON.stringify({ id: 'template-id', status: 'PENDING' }), {
      status: 200,
    });
  };
  globalThis.setTimeout = ((callback: () => void) => {
    callback();
    return originalSetTimeout(() => undefined, 0);
  }) as typeof globalThis.setTimeout;

  try {
    const client = new MetaWhatsAppClient('v99.0');
    const result = await client.createMessageTemplate('waba-id', 'token', {
      name: 'sample_template',
      language: 'en',
      category: 'UTILITY',
      components: [{ type: 'BODY', text: 'Hello' }],
    });

    assert.equal(result.id, 'template-id');
    assert.equal(attempts, 2);
  } finally {
    globalThis.fetch = originalFetch;
    globalThis.setTimeout = originalSetTimeout;
  }
});
