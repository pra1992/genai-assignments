import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import express from 'express';
import dotenv from 'dotenv';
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
const caseFields = {
  testCaseTitle: 'Synthetic case', module: 'Forms', testCaseDescription: 'Submit valid input',
  preconditions: 'Application is open', testSteps: ['Open form', 'Enter name', 'Check details', 'Submit', 'View result'],
  expectedResults: 'Submission succeeds', priority: 'P2', testType: 'Functional'
};

test('review versions, idempotency and selected feedback revision', { skip: !enabled }, async () => {
  const config = getPersistenceConfig(process.env);
  assert.ok(process.env.RAG_TEST_DATABASE && config.database === process.env.RAG_TEST_DATABASE);
  const store = await createPersistenceStore({ ...config, enabled: true });
  const ownerId = `b5-test-${randomUUID()}`;
  let conversationId;
  const prompts = [];
  const generator = new TestCaseGenerationService({
    config: getGenerationConfig({}),
    modelOptions: {
      modelFactory: () => RunnableLambda.from(value => {
        const prompt = JSON.parse(value.toChatMessages().at(-1).content.replace('Generate test cases from this JSON data: ', ''));
        prompts.push(prompt);
        return new AIMessage(JSON.stringify({ newTestCases: [
          { ...caseFields, testCaseTitle: prompt.feedback.length ? 'Synthetic boundary coverage' : caseFields.testCaseTitle, sourceCitations: [] },
          { ...caseFields, testCaseTitle: 'Second case', sourceCitations: [] }
        ] }));
      })
    }
  });
  const app = express();
  app.use(express.json());
  app.use('/api/v1/persistent-generation', createPersistentGenerationRouter({
    repository: store.repository, conversationService: new ConversationService({ repository: store.repository, generator }), ownerId
  }));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}/api/v1/persistent-generation`;
  async function request(path, method = 'GET', body, key) {
    const response = await fetch(base + path, {
      method, headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(key ? { 'Idempotency-Key': key } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {})
    });
    return { status: response.status, body: await response.json() };
  }
  try {
    conversationId = (await request('/conversations', 'POST', { sourceType: 'text' })).body.conversation.conversationId;
    const path = `/conversations/${conversationId}/executions`;
    const generation = { sourceType: 'text', mode: 'baseline', query: 'A synthetic form', countMode: 'custom', count: 2 };
    const initial = await request(path, 'POST', generation, 'first');
    assert.equal(initial.status, 201);
    const executionId = initial.body.execution.executionId;
    const original = initial.body.execution.result.response.newTestCases;
    const [first, second] = original;
    const reviewPath = caseId => `${path}/${executionId}/cases/${caseId}/reviews`;
    const start = { expectedCaseVersion: 1, expectedReviewVersion: 0 };

    assert.equal((await request(reviewPath(first.caseRecordId), 'POST', { ...start, action: 'reject', feedback: '  ' }, 'empty')).status, 400);
    assert.equal((await request(reviewPath(first.caseRecordId), 'POST', { ...start, action: 'edit', editedCase: { ...caseFields, testSteps: ['one'] } }, 'invalid-edit')).status, 400);
    const rejected = await request(reviewPath(first.caseRecordId), 'POST', { ...start, action: 'reject', feedback: 'Add a boundary check' }, 'reject');
    assert.equal(rejected.status, 201);
    assert.equal(rejected.body.review.status, 'rejected');
    assert.equal((await request(reviewPath(first.caseRecordId), 'POST', { ...start, action: 'reject', feedback: 'Add a boundary check' }, 'reject')).status, 200);
    assert.equal((await request(reviewPath(first.caseRecordId), 'POST', { ...start, action: 'reject', feedback: 'Different' }, 'reject')).status, 409);
    assert.equal((await request(reviewPath(first.caseRecordId), 'POST', { ...start, action: 'approve' }, 'stale')).status, 409);

    const secondReview = await request(reviewPath(second.caseRecordId), 'POST', { ...start, action: 'approve', feedback: 'UNSELECTED REVIEW TEXT' }, 'other');
    assert.equal(secondReview.status, 201);
    const edit = await request(reviewPath(first.caseRecordId), 'POST', {
      action: 'edit', expectedCaseVersion: 1, expectedReviewVersion: 1, feedback: 'Cover the limit',
      editedCase: { ...caseFields, testCaseTitle: 'Edited boundary case' }
    }, 'edit');
    assert.equal(edit.status, 201);
    assert.equal(edit.body.review.caseVersion, 2);
    assert.equal(edit.body.review.status, 'pending');
    assert.equal(edit.body.review.previousCase.testCaseTitle, first.testCaseTitle);
    const snapshot = await request(`${path}/${executionId}?limit=2`);
    assert.equal(snapshot.body.execution.result.response.newTestCases[0].testCaseTitle, first.testCaseTitle);
    assert.equal(snapshot.body.execution.currentCases[0].currentCase.testCaseTitle, 'Edited boundary case');
    assert.equal(snapshot.body.reviews.length, 2);
    assert.ok(snapshot.body.reviewsNextCursor);
    const otherOwner = await store.repository.getExecution({ ownerId, conversationId, executionId });
    assert.equal(otherOwner.result.response.newTestCases[0].testCaseTitle, first.testCaseTitle);
    await assert.rejects(store.repository.listReviews({ ownerId: 'other-owner', conversationId, executionId }), { code: 'NOT_FOUND' });

    const revision = {
      ...generation, parentExecutionId: executionId, feedbackIds: [edit.body.review.feedbackId],
      expectedVersions: [{ caseRecordId: first.caseRecordId, caseVersion: 2, reviewVersion: 2 }]
    };
    const revised = await request(path, 'POST', revision, 'revision');
    assert.equal(revised.status, 201);
    assert.equal(revised.body.execution.revision.parentExecutionId, executionId);
    assert.equal(revised.body.execution.revision.iteration, 1);
    assert.equal(revised.body.execution.result.response.newTestCases[0].testCaseTitle, 'Synthetic boundary coverage');
    assert.equal(prompts.at(-1).feedback.length, 1);
    assert.equal(prompts.at(-1).feedback[0].feedback, 'Cover the limit');
    assert.equal(prompts.at(-1).feedback[0].testCase.testCaseTitle, 'Edited boundary case');
    assert.ok(!JSON.stringify(prompts.at(-1)).includes('UNSELECTED REVIEW TEXT'));
    assert.equal((await request(path, 'POST', revision, 'revision')).status, 200);
    assert.equal(prompts.length, 2);
    assert.equal((await request(path, 'POST', { ...revision, feedbackIds: [randomUUID()] }, 'foreign')).status, 404);
    assert.equal((await request(path, 'POST', { ...revision, expectedVersions: [{ ...revision.expectedVersions[0], reviewVersion: 1 }] }, 'stale-revision')).status, 409);

    const revisedId = revised.body.execution.executionId;
    const revisedCaseId = revised.body.execution.result.response.newTestCases[0].caseRecordId;
    const revisedReviewPath = `${path}/${revisedId}/cases/${revisedCaseId}/reviews`;
    const duplicateReviews = await Promise.all(['same', 'same'].map(key => request(revisedReviewPath, 'POST', {
      ...start, action: 'approve', feedback: 'Synthetic review'
    }, key)));
    assert.deepEqual(duplicateReviews.map(item => item.status).sort(), [200, 201]);
    assert.equal(duplicateReviews[0].body.review.feedbackId, duplicateReviews[1].body.review.feedbackId);
    assert.equal((await request(path, 'POST', {
      ...revision, feedbackIds: [duplicateReviews[0].body.review.feedbackId]
    }, 'wrong-parent-feedback')).status, 404);

    const insertOne = store.repository.feedback.insertOne;
    store.repository.feedback.insertOne = async () => { throw new Error('injected feedback write failure'); };
    try {
      assert.equal((await request(reviewPath(second.caseRecordId), 'POST', {
        action: 'reject', feedback: 'Do not persist', expectedCaseVersion: 1, expectedReviewVersion: 1
      }, 'rollback')).status, 500);
      const afterFailure = await request(`${path}/${executionId}`);
      assert.equal(afterFailure.body.execution.currentCases[1].status, 'approved');
      assert.equal(afterFailure.body.execution.currentCases[1].reviewVersion, 1);
    } finally {
      store.repository.feedback.insertOne = insertOne;
    }

    const competing = await Promise.all(['one', 'two'].map(key => request(reviewPath(first.caseRecordId), 'POST', {
      action: 'approve', expectedCaseVersion: 2, expectedReviewVersion: 2
    }, key)));
    assert.deepEqual(competing.map(item => item.status).sort(), [201, 409]);
  } finally {
    if (conversationId) {
      const filter = { ownerId, conversationId };
      await store.repository.feedback.deleteMany(filter);
      await store.repository.messages.deleteMany(filter);
      await store.repository.executions.deleteMany(filter);
      await store.repository.conversations.deleteMany(filter);
    }
    await new Promise(resolve => server.close(resolve));
    await store.close();
  }
});
