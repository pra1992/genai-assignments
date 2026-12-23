// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  clearPendingOperation, persistentGenerationApi, readPendingOperation, savePendingOperation
} from './persistentGenerationApi';

beforeEach(() => sessionStorage.clear());
afterEach(() => vi.restoreAllMocks());

it('uses relative paths and preserves the supplied idempotency key and payload', async () => {
  const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
    ok: true, json: async () => ({ execution: { status: 'pending', executionId: 'e' } })
  });
  const payload = { sourceType: 'text', mode: 'baseline', query: 'Synthetic', countMode: 'auto' };
  await persistentGenerationApi.generate('conversation', payload, 'same-key');
  expect(fetch.mock.calls[0][0]).toBe('/api/v1/persistent-generation/conversations/conversation/executions');
  expect(fetch.mock.calls[0][1].headers['Idempotency-Key']).toBe('same-key');
  expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual(payload);
});

it('exposes actionable status, retry timing and correlation ID for rate limits', async () => {
  vi.spyOn(globalThis, 'fetch').mockResolvedValue({
    ok: false, status: 429, headers: { get: key => key === 'Retry-After' ? '5' : null },
    json: async () => ({ error: { code: 'RATE_LIMITED', message: 'Wait', retryable: true, correlationId: 'ref' } })
  });
  await expect(persistentGenerationApi.listConversations()).rejects.toMatchObject({
    code: 'RATE_LIMITED', retryable: true, retryAfter: '5', correlationId: 'ref', status: 429
  });
});

it('stores and clears pending recovery data and rejects corrupt data', () => {
  const operation = { kind: 'generation', key: 'key', conversationId: 'c', body: { query: 'Synthetic' } };
  savePendingOperation(operation);
  expect(readPendingOperation()).toEqual(operation);
  clearPendingOperation();
  expect(readPendingOperation()).toBeNull();
  sessionStorage.setItem('persistent-generation-pending-operation', '{invalid');
  expect(() => readPendingOperation()).toThrow(/unavailable or unreadable/);
});
