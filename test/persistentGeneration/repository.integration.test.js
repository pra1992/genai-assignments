import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import dotenv from 'dotenv';
import { AIMessage, HumanMessage } from '@langchain/core/messages';
import { getPersistenceConfig } from '../../src/services/persistentGeneration/readiness.js';
import { createPersistenceStore } from '../../src/services/persistentGeneration/repositories/createPersistenceStore.js';
import { MongoMessageHistory } from '../../src/services/persistentGeneration/repositories/MongoMessageHistory.js';

dotenv.config();
const enabled = process.env.RAG_RUN_INTEGRATION_TESTS === 'true';
const expectedDatabase = process.env.RAG_TEST_DATABASE;
const execFileAsync = promisify(execFile);

test('MongoDB persistence, isolation, transactions, leases and LangChain history', { skip: !enabled }, async () => {
  const config = getPersistenceConfig(process.env);
  assert.ok(expectedDatabase && config.database === expectedDatabase, 'RAG_TEST_DATABASE must match DB_NAME');
  const store = await createPersistenceStore({ ...config, enabled: true });
  const repo = store.repository;
  const ownerId = `b2-test-${randomUUID()}`;
  const conversations = [];
  const query = { text: 'Synthetic story', count: 2 };
  const pair = () => [new HumanMessage('Synthetic story'), new AIMessage('Synthetic test cases')];

  try {
    const conversation = await repo.createConversation({ ownerId, sourceType: 'text' });
    conversations.push(conversation.conversationId);
    const scoped = { ownerId, conversationId: conversation.conversationId };

    await assert.rejects(repo.getConversation({ ...scoped, ownerId: 'other-owner' }), { code: 'NOT_FOUND' });

    const first = await repo.startExecution({ ...scoped, idempotencyKey: 'first', request: query });
    assert.equal(first.created, true);
    const duplicate = await repo.startExecution({
      ...scoped, idempotencyKey: 'first', request: { count: 2, text: 'Synthetic story' }
    });
    assert.equal(duplicate.created, false);
    assert.equal(duplicate.execution.executionId, first.execution.executionId);
    await assert.rejects(
      repo.startExecution({ ...scoped, idempotencyKey: 'first', request: { text: 'different' } }),
      { code: 'IDEMPOTENCY_CONFLICT' }
    );
    await assert.rejects(
      repo.startExecution({ ...scoped, idempotencyKey: 'second', request: query }),
      { code: 'CONVERSATION_BUSY' }
    );
    await repo.renewLease({ ...scoped, lease: first.lease });
    const completed = await repo.completeExecution({
      ...scoped, lease: first.lease, result: { cases: ['synthetic'] }, messages: pair()
    });
    assert.equal(new Set(completed.memoryRecordIds).size, 2);
    await assert.rejects(
      repo.getExecution({ ...scoped, ownerId: 'other-owner', executionId: first.execution.executionId }),
      { code: 'NOT_FOUND' }
    );

    const history = new MongoMessageHistory(repo, ownerId, scoped.conversationId, 20);
    assert.deepEqual((await history.getMessages()).map(message => message.content), [
      'Synthetic story', 'Synthetic test cases'
    ]);
    assert.equal((await repo.getMemoryWindow({ ...scoped, limit: 1 })).truncated, true);
    await assert.rejects(new MongoMessageHistory(repo, 'other-owner', scoped.conversationId).getMessages(), { code: 'NOT_FOUND' });
    await assert.rejects(history.addMessage(new HumanMessage('unsafe')), /committed with their execution/);
    await assert.rejects(history.clear(), /retention policy/);

    const childScript = `
      import dotenv from 'dotenv';
      import { getPersistenceConfig } from './src/services/persistentGeneration/readiness.js';
      import { createPersistenceStore } from './src/services/persistentGeneration/repositories/createPersistenceStore.js';
      dotenv.config();
      const store = await createPersistenceStore({ ...getPersistenceConfig(process.env), enabled: true });
      try {
        const scope = { ownerId: process.env.TEST_OWNER, conversationId: process.env.TEST_CONVERSATION };
        const history = await store.repository.getMemoryWindow(scope);
        const execution = await store.repository.getExecution({ ...scope, executionId: process.env.TEST_EXECUTION });
        console.log(JSON.stringify({ count: history.messages.length, status: execution.status }));
      } finally {
        await store.close();
      }
    `;
    const child = await execFileAsync(process.execPath, ['--input-type=module', '-e', childScript], {
      env: {
        ...process.env, TEST_OWNER: ownerId, TEST_CONVERSATION: scoped.conversationId,
        TEST_EXECUTION: first.execution.executionId
      },
      timeout: 20000
    });
    assert.deepEqual(JSON.parse(child.stdout), { count: 2, status: 'completed' });

    const rollback = await repo.startExecution({ ...scoped, idempotencyKey: 'rollback', request: query });
    const insertMany = repo.messages.insertMany;
    repo.messages.insertMany = async () => { throw new Error('injected write failure'); };
    try {
      await assert.rejects(
        repo.completeExecution({ ...scoped, lease: rollback.lease, result: { cases: [] }, messages: pair() }),
        /injected write failure/
      );
    } finally {
      repo.messages.insertMany = insertMany;
    }
    assert.equal((await repo.getExecution({ ...scoped, executionId: rollback.execution.executionId })).status, 'pending');
    assert.equal((await repo.getMemoryWindow(scoped)).messages.length, 2);
    await repo.completeExecution({ ...scoped, lease: rollback.lease, result: { cases: [] }, messages: pair() });

    const expired = await repo.startExecution({ ...scoped, idempotencyKey: 'expired', request: query, leaseMs: 1000 });
    await new Promise(resolve => setTimeout(resolve, 1300));
    assert.equal((await repo.pendingMetrics({ ownerId })).expiredLeases, 1);
    await assert.rejects(
      repo.completeExecution({ ...scoped, lease: expired.lease, result: { cases: [] }, messages: pair() }),
      { code: 'LEASE_LOST' }
    );
    await assert.rejects(repo.renewLease({ ...scoped, lease: expired.lease }), { code: 'LEASE_LOST' });
    const replacement = await repo.startExecution({ ...scoped, idempotencyKey: 'replacement', request: query });
    assert.equal((await repo.getExecution({ ...scoped, executionId: expired.execution.executionId })).status, 'interrupted');
    await repo.failExecution({ ...scoped, lease: replacement.lease, errorCode: 'TEST_FAILURE' });
    assert.equal((await repo.getExecution({ ...scoped, executionId: replacement.execution.executionId })).status, 'failed');

    const recovery = await repo.startExecution({ ...scoped, idempotencyKey: 'recovery', request: query, leaseMs: 1000 });
    await new Promise(resolve => setTimeout(resolve, 1300));
    assert.equal(await repo.recoverExpiredExecution({ ...scoped, executionId: recovery.execution.executionId }), true);
    assert.equal((await repo.getExecution({ ...scoped, executionId: recovery.execution.executionId })).status, 'interrupted');

    const concurrentConversation = await repo.createConversation({ ownerId, sourceType: 'text' });
    conversations.push(concurrentConversation.conversationId);
    const concurrentScope = { ownerId, conversationId: concurrentConversation.conversationId };
    const sameRequest = { ...concurrentScope, idempotencyKey: 'same-request', request: query };
    const concurrentResults = await Promise.all([
      repo.startExecution(sameRequest),
      repo.startExecution(sameRequest)
    ]);
    assert.equal(concurrentResults.filter(result => result.created).length, 1);
    assert.equal(concurrentResults[0].execution.executionId, concurrentResults[1].execution.executionId);
    await repo.failExecution({
      ...concurrentScope,
      lease: concurrentResults.find(result => result.created).lease,
      errorCode: 'TEST_FAILURE'
    });

    const competing = await Promise.allSettled([
      repo.startExecution({ ...concurrentScope, idempotencyKey: 'competing-a', request: query }),
      repo.startExecution({ ...concurrentScope, idempotencyKey: 'competing-b', request: query })
    ]);
    assert.equal(competing.filter(result => result.status === 'fulfilled').length, 1);
    assert.equal(competing.find(result => result.status === 'rejected').reason.code, 'CONVERSATION_BUSY');
    await repo.failExecution({
      ...concurrentScope,
      lease: competing.find(result => result.status === 'fulfilled').value.lease,
      errorCode: 'TEST_FAILURE'
    });
  } finally {
    const filter = { ownerId, conversationId: { $in: conversations } };
    await repo.messages.deleteMany(filter);
    await repo.executions.deleteMany(filter);
    await repo.conversations.deleteMany(filter);
    await store.close();
  }
});
