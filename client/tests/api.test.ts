import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { api, ApiError } from '../src/api.js';
const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe('client API contract', () => {
  it('sends a JSON logout body with the required header and same-origin credentials', async () => {
    let called = false;
    globalThis.fetch = async (url, options) => {
      called = true;
      assert.equal(url, '/api/auth/logout');
      assert.equal(options?.method, 'POST');
      assert.equal(options?.credentials, 'same-origin');
      assert.equal(options?.body, '{}');
      const headers = new Headers(options?.headers);
      assert.equal(headers.get('X-Sliq-Request'), '1');
      assert.equal(headers.get('Content-Type'), 'application/json');
      return new Response(null, { status: 204 });
    };
    assert.equal(await api('/auth/logout', 'POST'), undefined);
    assert.equal(called, true);
  });
  it('keeps bodyless DELETE requests bodyless while retaining request protection', async () => {
    globalThis.fetch = async (_url, options) => {
      assert.equal(options?.body, undefined);
      assert.equal(new Headers(options?.headers).get('X-Sliq-Request'), '1');
      return new Response(null, { status: 204 });
    };
    await api('/members/example-id', 'DELETE');
  });
  it('preserves structured server errors for stale-edit handling', async () => {
    globalThis.fetch = async () =>
      Response.json(
        { error: { code: 'TICKET_CHANGED', message: 'Reload the latest version.' } },
        { status: 409 },
      );
    await assert.rejects(
      api('/tickets/example-id', 'PATCH', { priority: 'high' }),
      (error: unknown) =>
        error instanceof ApiError && error.status === 409 && error.code === 'TICKET_CHANGED',
    );
  });
  it('reports unavailable non-JSON responses without exposing parser errors', async () => {
    globalThis.fetch = async () => new Response('<html>Unavailable</html>', { status: 502 });
    await assert.rejects(
      api('/tickets'),
      (error: unknown) =>
        error instanceof ApiError && error.code === 'INVALID_RESPONSE' && error.status === 502,
    );
  });
  it('propagates cancellation and distinguishes network failure', async () => {
    globalThis.fetch = async () => {
      throw new DOMException('Aborted', 'AbortError');
    };
    await assert.rejects(
      api('/tickets'),
      (error: unknown) => error instanceof DOMException && error.name === 'AbortError',
    );
    globalThis.fetch = async () => {
      throw new TypeError('Network unavailable');
    };
    await assert.rejects(
      api('/tickets'),
      (error: unknown) => error instanceof ApiError && error.code === 'NETWORK_ERROR',
    );
  });
});
