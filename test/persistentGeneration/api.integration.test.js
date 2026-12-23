import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import express from 'express';
import dotenv from 'dotenv';
import { ObjectId } from 'mongodb';
import { AIMessage } from '@langchain/core/messages';
import { RunnableLambda } from '@langchain/core/runnables';
import { getPersistenceConfig } from '../../src/services/persistentGeneration/readiness.js';
import { createPersistenceStore } from '../../src/services/persistentGeneration/repositories/createPersistenceStore.js';
import { ConversationService } from '../../src/services/persistentGeneration/ConversationService.js';
import { getGenerationConfig } from '../../src/services/persistentGeneration/langchainGeneration.js';
import { TestCaseGenerationService } from '../../src/services/persistentGeneration/TestCaseGenerationService.js';
import { createPersistentGenerationRouter } from '../../server/routes/persistentGenerationRoutes.js';

dotenv.config();
const enabled = process.env.RAG_RUN_INTEGRATION_TESTS === 'true';
const execFileAsync = promisify(execFile);

test('persistent APIs save, resume, paginate and enforce idempotency', { skip: !enabled }, async () => {
  const config = getPersistenceConfig(process.env);
  assert.ok(process.env.RAG_TEST_DATABASE && config.database === process.env.RAG_TEST_DATABASE);
  const ownerId = `b4-test-${randomUUID()}`;
  const objectId = new ObjectId();
  const date = new Date('2024-01-02T03:04:05.000Z');
  let calls = 0;
  let store;
  let storeOpen = false;
  let server;
  let url;
  let conversationId;
  const generation = new TestCaseGenerationService({
    config: getGenerationConfig({}),
    modelOptions: {
      modelFactory: () => RunnableLambda.from(() => new AIMessage(JSON.stringify({ newTestCases: [{
        testCaseTitle: 'Synthetic', module: 'Forms', testCaseDescription: 'Submit valid input',
        preconditions: 'Application is open', testSteps: ['Open form', 'Enter name', 'Check details', 'Submit', 'View result'],
        expectedResults: 'Submission succeeds', priority: 'P2', testType: 'Functional', sourceCitations: []
      }] })))
    }
  });
  const generator = {
    async generate(request) {
      calls++;
      const result = await generation.generate(request);
      result.context.reference = { _id: objectId, date };
      return result;
    }
  };
  async function start() {
    store = await createPersistenceStore({ ...config, enabled: true });
    storeOpen = true;
    const app = express();
    app.use(express.json());
    app.use('/api/v1/persistent-generation', createPersistentGenerationRouter({
      repository: store.repository,
      conversationService: new ConversationService({ repository: store.repository, generator }),
      ownerId
    }));
    server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    url = `http://127.0.0.1:${server.address().port}/api/v1/persistent-generation`;
  }
  async function stop() {
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    await store.close();
    storeOpen = false;
  }
  async function request(path, { method = 'GET', body, key, headers = {} } = {}) {
    const response = await fetch(url + path, {
      method, headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(key ? { 'Idempotency-Key': key } : {}), ...headers },
      ...(body ? { body: JSON.stringify(body) } : {})
    });
    return { status: response.status, body: await response.json() };
  }
  try {
    await start();
    assert.equal((await store.readiness()).collections, 4);
    assert.deepEqual(await store.repository.pendingMetrics({ ownerId }), { count: 0, oldestAgeMs: null, expiredLeases: 0 });
    const denied = await request('/conversations', { headers: { Origin: 'https://example.invalid' } });
    assert.equal(denied.status, 403);
    const invalid = await request('/conversations', { method: 'POST', body: { sourceType: 'text', ownerId: 'other' } });
    assert.equal(invalid.status, 400);
    const created = await request('/conversations', { method: 'POST', body: { sourceType: 'text' } });
    assert.equal(created.status, 201);
    conversationId = created.body.conversation.conversationId;
    await assert.rejects(store.repository.getConversation({ ownerId: 'another-owner', conversationId }), { code: 'NOT_FOUND' });
    const path = `/conversations/${conversationId}/executions`;
    const input = { sourceType: 'text', mode: 'baseline', query: 'Synthetic first story' };
    const first = await request(path, { method: 'POST', body: input, key: 'first' });
    assert.equal(first.status, 201);
    assert.equal(first.body.execution.status, 'completed');
    assert.equal(first.body.execution.result.context.reference._id, objectId.toHexString());
    assert.equal(first.body.execution.result.context.reference.date, date.toISOString());
    const duplicate = await request(path, { method: 'POST', body: input, key: 'first' });
    assert.equal(duplicate.status, 200);
    assert.equal(calls, 1);
    assert.equal((await request(path, { method: 'POST', body: { ...input, query: 'different' }, key: 'first' })).status, 409);

    await stop();
    const childScript = `
      import express from 'express';
      import dotenv from 'dotenv';
      import { once } from 'node:events';
      import { getPersistenceConfig } from './src/services/persistentGeneration/readiness.js';
      import { createPersistenceStore } from './src/services/persistentGeneration/repositories/createPersistenceStore.js';
      import { ConversationService } from './src/services/persistentGeneration/ConversationService.js';
      import { PersistentOperations } from './src/services/persistentGeneration/operations.js';
      import { createPersistentGenerationRouter } from './server/routes/persistentGenerationRoutes.js';
      dotenv.config();
      const store = await createPersistenceStore({ ...getPersistenceConfig(process.env), enabled: true });
      let prior;
      const generator = { async generate({ history }) {
        prior = history.map(message => message.content);
        return { response: { newTestCases: [{ testCaseTitle: 'Synthetic' }] }, context: {} };
      } };
      const app = express();
      app.use(express.json());
      app.use('/api/v1/persistent-generation', createPersistentGenerationRouter({
        repository: store.repository,
        conversationService: new ConversationService({ repository: store.repository, generator }),
        ownerId: process.env.TEST_OWNER, operations: new PersistentOperations({ log: () => {} })
      }));
      const server = app.listen(0, '127.0.0.1');
      await once(server, 'listening');
      try {
        const url = 'http://127.0.0.1:' + server.address().port +
          '/api/v1/persistent-generation/conversations/' + process.env.TEST_CONVERSATION + '/executions';
        const response = await fetch(url, { method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 'second' },
          body: JSON.stringify({ sourceType: 'text', mode: 'baseline', query: 'Synthetic second story' })
        });
        console.log(JSON.stringify({ status: response.status, prior }));
      } finally {
        await new Promise(resolve => server.close(resolve));
        await store.close();
      }
    `;
    const child = await execFileAsync(process.execPath, ['--input-type=module', '-e', childScript], {
      env: { ...process.env, TEST_OWNER: ownerId, TEST_CONVERSATION: conversationId },
      timeout: 30000
    });
    const resumed = JSON.parse(child.stdout);
    assert.equal(resumed.status, 201);
    assert.equal(resumed.prior.length, 2);
    assert.equal(resumed.prior[0], 'Synthetic first story');
    await start();
    const page = await request(`/conversations/${conversationId}?limit=2`);
    assert.equal(page.body.messages.length, 2);
    assert.ok(page.body.nextCursor);
    const older = await request(`/conversations/${conversationId}?limit=2&cursor=${page.body.nextCursor}`);
    assert.equal(older.body.messages.length, 2);
    assert.equal(older.body.messages[0].content, 'Synthetic first story');
    const executions = await request(`${path}?limit=1`);
    assert.equal(executions.body.executions.length, 1);
    assert.ok(executions.body.nextCursor);
    assert.equal((await request(`${path}?limit=101`)).status, 400);

    const insertMany = store.repository.messages.insertMany;
    store.repository.messages.insertMany = async () => { throw new Error('injected write failure'); };
    try {
      const failedWrite = await request(path, { method: 'POST', body: input, key: 'failed-write' });
      assert.equal(failedWrite.status, 503);
      assert.equal(failedWrite.body.error.code, 'COMMIT_UNCERTAIN');
      assert.match(failedWrite.body.error.executionId, /^[0-9a-f-]{36}$/);
      assert.equal((await request(path, { method: 'POST', body: input, key: 'failed-write' })).status, 202);
      assert.equal(calls, 2);
      const historyAfterFailure = await store.repository.getMemoryWindow({ ownerId, conversationId });
      assert.equal(historyAfterFailure.messages.length, 4);
      assert.equal((await store.repository.pendingMetrics({ ownerId })).count, 1);
    } finally {
      store.repository.messages.insertMany = insertMany;
    }
  } finally {
    if (conversationId && !storeOpen) {
      store = await createPersistenceStore({ ...config, enabled: true });
      storeOpen = true;
    }
    if (storeOpen && conversationId) {
      const filter = { ownerId, conversationId };
      await store.repository.messages.deleteMany(filter);
      await store.repository.executions.deleteMany(filter);
      await store.repository.conversations.deleteMany(filter);
    }
    if (server && server.listening) await stop();
    else if (storeOpen) await store.close();
  }
});
