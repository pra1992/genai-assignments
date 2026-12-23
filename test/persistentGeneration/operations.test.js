import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import express from 'express';
import { PersistentOperations } from '../../src/services/persistentGeneration/operations.js';
import { GenerationError } from '../../src/services/persistentGeneration/langchainGeneration.js';
import { createPersistentGateway, createPersistentGenerationRouter } from '../../server/routes/persistentGenerationRoutes.js';

async function harness(execute) {
  let time = 1_000_000;
  const logs = [];
  const operations = new PersistentOperations({ now: () => time, log: entry => logs.push(entry) });
  let ready = true;
  const repository = {
    listConversations: async () => ({ items: [], nextCursor: null }),
    pendingMetrics: async () => ({ count: 1, oldestAgeMs: 200 })
  };
  const app = express();
  const prefix = '/api/v1/persistent-generation';
  app.use(prefix, createPersistentGateway(operations));
  app.use(prefix, createPersistentGenerationRouter({
    repository, conversationService: { execute }, ownerId: 'test-local',
    operations, useOperationsMiddleware: false,
    readiness: async () => { if (!ready) throw new Error('private database details'); }
  }));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    base: `http://127.0.0.1:${server.address().port}${prefix}`,
    operations, logs, advance: ms => { time += ms; }, setReady: value => { ready = value; },
    close: () => new Promise(resolve => server.close(resolve))
  };
}

const requestBody = JSON.stringify({ sourceType: 'text', mode: 'baseline', query: 'private synthetic query' });
const post = (base, conversationId, key = randomUUID(), upper = false) => fetch(
  `${base}/${upper ? 'Conversations' : 'conversations'}/${conversationId}/${upper ? 'Executions' : 'executions'}`,
  { method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key }, body: requestBody }
);

test('enforces exact generation arrival and concurrent limits without queuing', async () => {
  let release;
  let started;
  const active = new Promise(resolve => { release = resolve; });
  const bothStarted = new Promise(resolve => { started = resolve; });
  let count = 0;
  const h = await harness(async ({ observe }) => {
    count++;
    observe({ stage: 'model_generation', status: 'succeeded', durationMs: 2, provider: 'groq',
      model: 'synthetic', retry: false, fallback: false }, randomUUID());
    if (count <= 2) {
      if (count === 2) started();
      await active;
    }
    return { created: true, execution: { executionId: randomUUID(), status: 'completed' } };
  });
  try {
    const id = randomUUID();
    const first = post(h.base, id);
    const second = post(h.base, id);
    await bothStarted;
    const busy = await post(h.base, id);
    assert.equal(busy.status, 429);
    assert.equal(busy.headers.get('retry-after'), '1');
    release();
    assert.equal((await first).status, 201);
    assert.equal((await second).status, 201);
    for (let index = 0; index < 7; index++) assert.equal((await post(h.base, id, randomUUID(), true)).status, 201);
    const limited = await post(h.base, id, randomUUID(), true);
    assert.equal(limited.status, 429);
    assert.equal(limited.headers.get('retry-after'), '60');
    assert.equal((await limited.json()).error.code, 'RATE_LIMITED');
    h.advance(60_000);
    assert.equal((await post(h.base, id)).status, 201);
    assert.equal(h.operations.snapshot().inFlightGenerations, 0);
    assert.equal(h.operations.snapshot().providers.groq.attempts, 10);
    assert.ok(!JSON.stringify(h.logs).includes('private synthetic query'));
  } finally {
    release();
    await h.close();
  }
});

test('read limits, health, readiness, metrics, and local request validation', async () => {
  const h = await harness(async () => { throw new Error('not used'); });
  try {
    assert.equal((await fetch(`${h.base}/health`)).status, 200);
    assert.equal((await fetch(`${h.base}/readiness`)).status, 200);
    h.setReady(false);
    const notReady = await fetch(`${h.base}/readiness`);
    assert.equal(notReady.status, 503);
    assert.ok(!(await notReady.text()).includes('private database details'));
    h.setReady(true);
    const metrics = await (await fetch(`${h.base}/metrics`)).json();
    assert.equal(metrics.metrics.pendingExecutions.count, 1);
    const denied = await fetch(`${h.base}/conversations`, { method: 'OPTIONS', headers: {
      Origin: 'https://remote.invalid', 'Access-Control-Request-Method': 'POST'
    } });
    assert.equal(denied.status, 403);
    const invalid = await fetch(`${h.base}/conversations`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{'
    });

    assert.equal(invalid.status, 400);
    assert.equal((await invalid.json()).error.code, 'INVALID_INPUT');
    const oversized = await fetch(`${h.base}/conversations`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: 'x'.repeat(140_000) })
    });

    assert.equal(oversized.status, 413);
    assert.equal((await oversized.json()).error.code, 'TOO_LARGE');
    for (let index = 0; index < 55; index++) assert.equal((await fetch(`${h.base}/conversations`)).status, 200);
    assert.equal((await fetch(`${h.base}/conversations`)).status, 429);
    assert.equal((await fetch(`${h.base}/health`)).status, 200);
    h.advance(60_000);
    assert.equal((await fetch(`${h.base}/conversations`)).status, 200);
  } finally {
    await h.close();
  }
});

test('maps provider timeouts without exposing provider details', async () => {
  const h = await harness(async () => { throw new GenerationError('PROVIDER_TIMEOUT', 'Configured model providers timed out'); });
  try {
    const response = await post(h.base, randomUUID());
    assert.equal(response.status, 504);
    assert.equal((await response.json()).error.code, 'PROVIDER_TIMEOUT');
    assert.equal(h.logs.at(-1).errorCode, 'PROVIDER_TIMEOUT');
  } finally {
    await h.close();
  }
});
