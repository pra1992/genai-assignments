import express from 'express';
import cors from 'cors';
import { randomUUID } from 'node:crypto';
import { MongoError } from 'mongodb';
import { GenerationError } from '../../src/services/persistentGeneration/langchainGeneration.js';
import { PersistenceError } from '../../src/services/persistentGeneration/repositories/PersistenceRepository.js';
import { PersistentOperations } from '../../src/services/persistentGeneration/operations.js';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const allowedCodes = {
  INVALID_INPUT: [400, false], INVALID_CONFIG: [503, false], NOT_FOUND: [404, false],
  TOO_LARGE: [413, false], CONTEXT_TOO_LARGE: [413, false], NO_RAG_CONTEXT: [400, false],
  IDEMPOTENCY_CONFLICT: [409, false], VERSION_CONFLICT: [409, false], CONVERSATION_BUSY: [409, true], EXECUTION_CONFLICT: [409, false],
  LEASE_LOST: [409, true], INVALID_OUTPUT: [502, false], PROVIDER_ERROR: [502, false],
  PROVIDER_NOT_CONFIGURED: [503, false], PROVIDER_UNAVAILABLE: [503, true], RETRIEVAL_FAILED: [502, true],
  PROVIDER_TIMEOUT: [504, true], STORAGE_UNAVAILABLE: [503, true], COMMIT_UNCERTAIN: [503, true]
};

export function localOnly(req, res, next) {
  if (!req.correlationId) req.correlationId = randomUUID();
  res.set('X-Correlation-ID', req.correlationId);
  const address = req.socket.remoteAddress;
  const host = (req.headers.host || '').toLowerCase();
  const origin = req.headers.origin;
  const localAddress = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(address);
  const localHost = /^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/.test(host);
  let localOrigin = true;
  if (origin) {
    try {
      const parsed = new URL(origin);
      localOrigin = ['http:', 'https:'].includes(parsed.protocol) &&
        ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname);
    } catch {
      localOrigin = false;
    }
  }
  if (!localAddress || !localHost || !localOrigin) {
    return res.status(403).json({ error: { code: 'LOCAL_ONLY', message: 'Persistent generation is restricted to trusted local access', retryable: false, correlationId: req.correlationId } });
  }
  next();
}

export function createPersistentGateway(operations) {
  const gateway = express.Router();
  gateway.use(localOnly, operations.middleware(), cors({ origin: true }), express.json({ limit: '128kb' }));
  gateway.use((error, req, res, next) => {
    const status = error.type === 'entity.too.large' ? 413 : error.status >= 400 && error.status < 500 ? 400 : 500;
    const code = status === 413 ? 'TOO_LARGE' : status === 400 ? 'INVALID_INPUT' : 'INTERNAL_ERROR';
    req.persistent.errorCode = code;
    res.status(status).json({ error: {
      code, message: status === 413 ? 'Request body is too large' : status === 400 ? 'Invalid request body' : 'Request processing failed',
      retryable: false, correlationId: req.correlationId
    } });
  });
  return gateway;
}

function route(handler) {
  return (req, res, next) => Promise.resolve(handler(req, res)).catch(next);
}

function id(value) {
  if (!uuid.test(value || '')) throw new GenerationError('INVALID_INPUT', 'A valid UUID is required');
  return value;
}

function pageSize(value) {
  if (value === undefined) return 20;
  if (typeof value !== 'string' || !/^[1-9]\d*$/.test(value) || Number(value) > 100) {
    throw new GenerationError('INVALID_INPUT', 'Page size must be between 1 and 100');
  }
  return Number(value);
}

function executionView(execution) {
  const { _id, ownerId, requestHash, idempotencyKey, ...safe } = execution;
  const cases = execution.result?.response?.newTestCases;
  if (!Array.isArray(cases)) return safe;
  return {
    ...safe,
    currentCases: cases.map(item => execution.caseStates?.[item.caseRecordId] || {
      caseVersion: 1, reviewVersion: 0, status: 'pending', currentCase: item
    })
  };
}

function parseRequest(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body) ||
      Object.keys(body).some(key => !['sourceType', 'mode', 'query', 'storyKey', 'countMode', 'count', 'parentExecutionId', 'feedbackIds', 'expectedVersions'].includes(key))) {
    throw new GenerationError('INVALID_INPUT', 'Invalid generation request fields');
  }
  const { sourceType, mode, query, storyKey, countMode = 'auto', count } = body;
  const { parentExecutionId, feedbackIds, expectedVersions } = body;
  if (!['text', 'jira'].includes(sourceType) || !['rag', 'baseline'].includes(mode) ||
      !['auto', 'custom'].includes(countMode) ||
      (countMode === 'custom' && (!Number.isInteger(count) || count < 1 || count > 50)) ||
      (countMode === 'auto' && count !== undefined) ||
      (sourceType === 'text' && (typeof query !== 'string' || !query.trim() || query.length > 30000 || storyKey !== undefined)) ||
      (sourceType === 'jira' && (typeof storyKey !== 'string' || !/^[A-Za-z][A-Za-z0-9_]*-\d+$/.test(storyKey.trim()) || query !== undefined))) {
    throw new GenerationError('INVALID_INPUT', 'Invalid source, mode, story, or count');
  }
  if (parentExecutionId !== undefined) {
    id(parentExecutionId);
    if (!Array.isArray(feedbackIds) || !feedbackIds.length || feedbackIds.length > 50 ||
        feedbackIds.some(value => !uuid.test(value || '')) || new Set(feedbackIds).size !== feedbackIds.length ||
        !Array.isArray(expectedVersions) || !expectedVersions.length || expectedVersions.length > 50 ||
        expectedVersions.some(value => !value || typeof value !== 'object' || Array.isArray(value) ||
          Object.keys(value).some(key => !['caseRecordId', 'caseVersion', 'reviewVersion'].includes(key)) ||
          !uuid.test(value.caseRecordId || '') || !Number.isSafeInteger(value.caseVersion) || value.caseVersion < 1 ||
          !Number.isSafeInteger(value.reviewVersion) || value.reviewVersion < 0)) {
      throw new GenerationError('INVALID_INPUT', 'Invalid revision feedback or expected versions');
    }
  } else if (feedbackIds !== undefined || expectedVersions !== undefined) {
    throw new GenerationError('INVALID_INPUT', 'Revision feedback requires a parent execution');
  }
  return {
    sourceType, mode, countMode,
    ...(sourceType === 'text' ? { query: query.trim() } : { storyKey: storyKey.trim().toUpperCase() }),
    ...(countMode === 'custom' ? { count } : {}),
    ...(parentExecutionId !== undefined ? { parentExecutionId, feedbackIds, expectedVersions } : {})
  };
}

function idempotencyKey(req) {
  const key = req.get('Idempotency-Key');
  if (typeof key !== 'string' || !key.trim() || key.length > 200) {
    throw new GenerationError('INVALID_INPUT', 'Idempotency-Key header is required');
  }
  return key;
}

function parseReview(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body) ||
      Object.keys(body).some(key => !['action', 'feedback', 'expectedCaseVersion', 'expectedReviewVersion', 'editedCase'].includes(key))) {
    throw new GenerationError('INVALID_INPUT', 'Invalid review fields');
  }
  const { action, feedback = '', expectedCaseVersion, expectedReviewVersion, editedCase } = body;
  const fields = ['testCaseTitle', 'module', 'testCaseDescription', 'preconditions', 'testSteps', 'expectedResults', 'priority', 'testType'];
  if (!['approve', 'reject', 'edit'].includes(action) || typeof feedback !== 'string' || feedback.length > 2000 ||
      (action === 'reject' && !feedback.trim()) ||
      !Number.isSafeInteger(expectedCaseVersion) || expectedCaseVersion < 1 ||
      !Number.isSafeInteger(expectedReviewVersion) || expectedReviewVersion < 0 ||
      (action !== 'edit' && editedCase !== undefined) ||
      (action === 'edit' && (!editedCase || typeof editedCase !== 'object' || Array.isArray(editedCase) ||
        Object.keys(editedCase).length !== fields.length || Object.keys(editedCase).some(key => !fields.includes(key))))) {
    throw new GenerationError('INVALID_INPUT', 'Invalid action, feedback, versions, or edited case');
  }
  return { action, feedback: feedback.trim(), expectedCaseVersion, expectedReviewVersion, ...(action === 'edit' ? { editedCase } : {}) };
}

function eventView(event) {
  const { _id, ownerId, requestHash, idempotencyKey, ...safe } = event;
  return safe;
}

export function createPersistentGenerationRouter({
  repository, conversationService, ownerId, readiness, operations = new PersistentOperations(), useOperationsMiddleware = true
}) {
  const router = express.Router();
  router.use(localOnly);
  if (useOperationsMiddleware) router.use(operations.middleware());

  router.get('/health', (req, res) => res.json({ status: 'ok' }));
  router.get('/readiness', route(async (req, res) => {
    if (!readiness) throw new PersistenceError('INVALID_CONFIG', 'Readiness check is not configured');
    try {
      await readiness();
    } catch (error) {
      throw new PersistenceError('STORAGE_UNAVAILABLE', 'Persistent storage is not ready');
    }
    res.json({ status: 'ready' });
  }));
  router.get('/metrics', route(async (req, res) => {
    const pending = await repository.pendingMetrics({ ownerId });
    res.json({ metrics: { ...operations.snapshot(), pendingExecutions: pending } });
  }));

  router.post('/conversations', route(async (req, res) => {
    const { sourceType, title = '' } = req.body || {};
    if (!['text', 'jira'].includes(sourceType) || typeof title !== 'string' || title.length > 200 ||
        Object.keys(req.body || {}).some(key => !['sourceType', 'title'].includes(key))) {
      throw new GenerationError('INVALID_INPUT', 'Invalid conversation source or title');
    }
    const conversation = await repository.createConversation({ ownerId, sourceType, title });
    const { _id, ownerId: ignored, ...safe } = conversation;
    res.status(201).json({ conversation: safe });
  }));
  router.get('/conversations', route(async (req, res) => {
    const result = await repository.listConversations({ ownerId, limit: pageSize(req.query.limit), cursor: req.query.cursor });
    res.json({ conversations: result.items.map(({ ownerId: ignored, ...item }) => item), nextCursor: result.nextCursor });
  }));
  router.get('/conversations/:conversationId', route(async (req, res) => {
    const conversationId = id(req.params.conversationId);
    const conversation = await repository.getConversation({ ownerId, conversationId });
    const history = await repository.listMessages({ ownerId, conversationId, limit: pageSize(req.query.limit), cursor: req.query.cursor });
    const { ownerId: ignored, ...safe } = conversation;
    res.json({ conversation: safe, messages: history.items, nextCursor: history.nextCursor });
  }));
  router.post('/conversations/:conversationId/executions', route(async (req, res) => {
    const conversationId = id(req.params.conversationId);
    req.persistent.conversationId = conversationId;
    const request = parseRequest(req.body);
    const key = idempotencyKey(req);
    await operations.generation(req, res, async () => {
      const result = await conversationService.execute({
        ownerId, conversationId, idempotencyKey: key, request,
        observe: (event, executionId) => {
          req.persistent.executionId = executionId;
          operations.observe(event, { correlationId: req.correlationId, conversationId, executionId });
        }
      });
      const execution = executionView(result.execution);
      req.persistent.executionId = execution.executionId;
      if (execution.status === 'pending') return res.status(202).json({ execution });
      if (execution.status !== 'completed') {
        req.persistent.errorCode = 'EXECUTION_NOT_COMPLETED';
        return res.status(409).json({ error: { code: 'EXECUTION_NOT_COMPLETED', message: 'Execution did not complete', retryable: false, correlationId: req.correlationId }, execution });
      }
      if (result.created) {
        operations.stats.completedGenerations++;
        if (request.parentExecutionId) operations.stats.revisions++;
      }
      res.status(result.created ? 201 : 200).json({ execution });
    });
  }));
  router.get('/conversations/:conversationId/executions', route(async (req, res) => {
    const conversationId = id(req.params.conversationId);
    const result = await repository.listExecutions({ ownerId, conversationId, limit: pageSize(req.query.limit), cursor: req.query.cursor });
    res.json({ executions: result.items.map(executionView), nextCursor: result.nextCursor });
  }));
  router.get('/conversations/:conversationId/executions/:executionId', route(async (req, res) => {
    const scoped = { ownerId, conversationId: id(req.params.conversationId), executionId: id(req.params.executionId) };
    const execution = await repository.getExecution(scoped);
    const reviews = await repository.listReviews({ ...scoped, limit: pageSize(req.query.limit), cursor: req.query.cursor });
    res.json({ execution: executionView(execution), reviews: reviews.items, reviewsNextCursor: reviews.nextCursor });
  }));
  router.post('/conversations/:conversationId/executions/:executionId/cases/:caseRecordId/reviews', route(async (req, res) => {
    const review = parseReview(req.body);
    req.persistent.category = 'review';
    req.persistent.conversationId = id(req.params.conversationId);
    req.persistent.executionId = id(req.params.executionId);
    const result = await repository.reviewCase({
      ownerId, conversationId: req.persistent.conversationId, executionId: req.persistent.executionId,
      caseRecordId: id(req.params.caseRecordId), idempotencyKey: idempotencyKey(req), review
    });
    if (result.created) operations.stats.reviews[review.action]++;
    res.status(result.created ? 201 : 200).json({ review: eventView(result.event) });
  }));
  router.use((error, req, res, next) => {
    const known = error instanceof GenerationError || error instanceof PersistenceError;
    const code = known && allowedCodes[error.code] ? error.code : error instanceof MongoError ? 'STORAGE_UNAVAILABLE' : 'INTERNAL_ERROR';
    const [status, retryable] = allowedCodes[code] || [500, false];
    req.persistent.errorCode = code;
    if (uuid.test(error.executionId || '')) req.persistent.executionId = error.executionId;
    res.status(status).json({ error: {
      code, message: known && allowedCodes[code] ? error.message : code === 'STORAGE_UNAVAILABLE' ? 'Persistent storage is unavailable' : 'Persistent generation failed',
      retryable, correlationId: req.correlationId,
      ...(uuid.test(error.executionId || '') ? { executionId: error.executionId } : {})
    } });
  });
  return router;
}
