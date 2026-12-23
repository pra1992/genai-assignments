// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import PersistentGenerationWorkspace from './PersistentGenerationWorkspace';

vi.setConfig({ testTimeout: 30000 });
const conversation = { conversationId: '00000000-0000-4000-8000-000000000001', sourceType: 'text', title: '' };
const testCase = {
  caseRecordId: '00000000-0000-4000-8000-000000000003', testCaseId: 'TC_1', testCaseTitle: 'Synthetic case',
  module: 'Forms', testCaseDescription: 'Example', preconditions: 'Ready', testSteps: '1. Open\r\n2. Enter\r\n3. Check\r\n4. Submit\r\n5. Inspect',
  expectedResults: 'Success', priority: 'P2', testType: 'Functional'
};
const request = { sourceType: 'text', mode: 'rag', countMode: 'auto', query: 'Synthetic input' };
const execution = {
  executionId: '00000000-0000-4000-8000-000000000002', status: 'completed', request,
  currentCases: [{ caseVersion: 1, reviewVersion: 0, status: 'pending', currentCase: testCase }],
  result: { generation: { provider: 'groq', model: 'test-model', mode: 'rag' }, context: { warnings: [] }, timestamp: '2025-01-01T00:00:00Z' }
};
const response = data => ({ ok: true, status: 200, json: async () => data });

beforeEach(() => sessionStorage.clear());
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it('retries an interrupted generation after remount with the identical key and body', async () => {
  const user = userEvent.setup();
  let generationAttempts = 0;
  const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, options) => {
    const method = options.method;
    if (url.endsWith('/conversations') && method === 'POST') return response({ conversation });
    if (url.endsWith('/conversations') && method === 'GET') return response({ conversations: [], nextCursor: null });
    if (url.endsWith('/executions') && method === 'POST') {
      generationAttempts++;
      if (generationAttempts === 1) throw new Error('connection lost');
      return response({ execution });
    }
    if (url.endsWith('/executions') && method === 'GET') return response({ executions: [execution], nextCursor: null });
    if (url.endsWith(`/executions/${execution.executionId}`)) return response({ execution, reviews: [], reviewsNextCursor: null });
    if (url.endsWith(`/conversations/${conversation.conversationId}`)) return response({ conversation, messages: [], nextCursor: null });
    throw new Error(`Unexpected request: ${url}`);
  });
  const first = render(<PersistentGenerationWorkspace mode="api" />);
  await user.click(screen.getByRole('button', { name: 'New conversation' }));
  await screen.findByText(/Selected conversation: 00000000/);
  await user.type(screen.getByRole('textbox', { name: 'User story or query' }), 'Synthetic input');
  await user.click(screen.getByRole('button', { name: 'Generate cases' }));
  expect(await screen.findByText(/backend could not be reached/i)).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Generate cases' }).disabled).toBe(true);
  first.unmount();

  render(<PersistentGenerationWorkspace mode="api" />);
  await user.click(await screen.findByRole('button', { name: 'Retry pending request' }));
  expect(await screen.findByText(/TC_1: Synthetic case/)).toBeTruthy();
  const posts = fetch.mock.calls.filter(([url, options]) => url.endsWith('/executions') && options.method === 'POST');
  expect(posts).toHaveLength(2);
  expect(posts[0][1].headers['Idempotency-Key']).toBe(posts[1][1].headers['Idempotency-Key']);
  expect(posts[0][1].body).toBe(posts[1][1].body);
  expect(sessionStorage.getItem('persistent-generation-pending-operation')).toBeNull();
});

it('tracks a pending execution until it completes without creating a second execution', async () => {
  const user = userEvent.setup();
  let detailCalls = 0;
  const pendingExecution = { executionId: execution.executionId, status: 'pending', request };
  const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, options) => {
    if (url.endsWith('/conversations') && options.method === 'POST') return response({ conversation });
    if (url.endsWith('/conversations') && options.method === 'GET') return response({ conversations: [], nextCursor: null });
    if (url.endsWith('/executions') && options.method === 'POST') return response({ execution: pendingExecution });
    if (url.endsWith('/executions') && options.method === 'GET') return response({ executions: [pendingExecution], nextCursor: null });
    if (url.endsWith(`/executions/${execution.executionId}`)) {
      detailCalls++;
      return response({ execution: detailCalls === 1 ? pendingExecution : execution, reviews: [], reviewsNextCursor: null });
    }
    if (url.endsWith(`/conversations/${conversation.conversationId}`)) return response({ conversation, messages: [], nextCursor: null });
    throw new Error(`Unexpected request: ${url}`);
  });
  render(<PersistentGenerationWorkspace mode="api" />);
  await user.click(screen.getByRole('button', { name: 'New conversation' }));
  await screen.findByText(/Selected conversation: 00000000/);
  await user.type(screen.getByRole('textbox', { name: 'User story or query' }), 'Synthetic input');
  await user.click(screen.getByRole('button', { name: 'Generate cases' }));
  expect(await screen.findByText(/Status: pending/)).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Generate cases' }).disabled).toBe(true);
  expect(await screen.findByText(/TC_1: Synthetic case/, {}, { timeout: 8000 })).toBeTruthy();
  expect(fetch.mock.calls.filter(([url, options]) => url.endsWith('/executions') && options.method === 'POST')).toHaveLength(1);
  expect(sessionStorage.getItem('persistent-generation-pending-operation')).toBeNull();
});
