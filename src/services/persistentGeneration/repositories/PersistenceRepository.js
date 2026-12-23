import { createHash, randomUUID } from 'node:crypto';
import { BSON } from 'mongodb';
import {
  mapChatMessagesToStoredMessages,
  mapStoredMessagesToChatMessages
} from '@langchain/core/messages';
import { GenerationError, normalizeCaseFields } from '../langchainGeneration.js';

const MAX_DOCUMENT_BYTES = 6 * 1024 * 1024;
const MAX_MESSAGE_BYTES = 256 * 1024;
const MAX_HISTORY_MESSAGES = 100;

export class PersistenceError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

function requireString(value, name) {
  if (typeof value !== 'string' || !value.trim() || value.length > 200) {
    throw new PersistenceError('INVALID_INPUT', `${name} must be a non-empty string of at most 200 characters`);
  }
  return value;
}

function stableJson(value, seen = new Set(), depth = 0) {
  if (depth > 64) throw new PersistenceError('INVALID_INPUT', 'Execution input is nested too deeply');
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return JSON.stringify(value);
  if (typeof value === 'number' && Number.isFinite(value)) return JSON.stringify(value);
  if (value && (Array.isArray(value) || Object.getPrototypeOf(value) === Object.prototype)) {
    if (seen.has(value)) throw new PersistenceError('INVALID_INPUT', 'Execution input cannot contain cycles');
    seen.add(value);
    const result = Array.isArray(value)
      ? `[${Array.from(value, item => stableJson(item, seen, depth + 1)).join(',')}]`
      : `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stableJson(value[key], seen, depth + 1)}`).join(',')}}`;
    seen.delete(value);
    return result;
  }
  throw new PersistenceError('INVALID_INPUT', 'Execution input must contain only JSON values');
}

function ensureSize(document, limit = MAX_DOCUMENT_BYTES) {
  if (BSON.calculateObjectSize(document) > limit) {
    throw new PersistenceError('TOO_LARGE', 'Persistence record exceeds the allowed size');
  }
}

function scope(ownerId, conversationId) {
  return {
    ownerId: requireString(ownerId, 'ownerId'),
    conversationId: requireString(conversationId, 'conversationId')
  };
}

function activeLeaseFilter(scoped, lease) {
  if (!Number.isSafeInteger(lease?.fence) || lease.fence < 1) {
    throw new PersistenceError('INVALID_INPUT', 'A valid lease fence is required');
  }
  return {
    ...scoped,
    'lease.executionId': requireString(lease?.executionId, 'executionId'),
    'lease.token': requireString(lease?.token, 'lease token'),
    'lease.fence': lease.fence,
    $expr: { $gt: ['$lease.expiresAt', '$$NOW'] }
  };
}

function leaseDuration(leaseMs) {
  if (!Number.isInteger(leaseMs) || leaseMs < 1000 || leaseMs > 30 * 60 * 1000) {
    throw new PersistenceError('INVALID_INPUT', 'leaseMs must be between 1000 and 1800000');
  }
  return leaseMs;
}

function pagination(limit, cursor) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new PersistenceError('INVALID_INPUT', 'Page size must be between 1 and 100');
  }
  if (!cursor) return null;
  try {
    const data = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    const date = new Date(data.date);
    if (Number.isNaN(date.valueOf()) || typeof data.id !== 'string' || !/^[0-9a-f-]{36}$/i.test(data.id)) throw new Error();
    return { date, id: data.id };
  } catch {
    throw new PersistenceError('INVALID_INPUT', 'Invalid pagination cursor');
  }
}

function nextCursor(record, dateField, idField) {
  return Buffer.from(JSON.stringify({ date: record[dateField], id: record[idField] })).toString('base64url');
}

function caseState(execution, caseRecordId) {
  const original = execution.result?.response?.newTestCases?.find(item => item.caseRecordId === caseRecordId);
  if (!original) throw new PersistenceError('NOT_FOUND', 'Test case not found');
  return execution.caseStates?.[caseRecordId] || {
    caseVersion: 1, reviewVersion: 0, status: 'pending', currentCase: original
  };
}

export class PersistenceRepository {
  constructor(client, config) {
    this.client = client;
    const db = client.db(config.database);
    this.conversations = db.collection(config.collections.RAG_CONVERSATIONS_COLLECTION);
    this.messages = db.collection(config.collections.RAG_MEMORY_COLLECTION);
    this.executions = db.collection(config.collections.RAG_EXECUTIONS_COLLECTION);
    this.feedback = db.collection(config.collections.RAG_FEEDBACK_COLLECTION);
  }

  async transaction(work) {
    const session = this.client.startSession();
    try {
      return await session.withTransaction(() => work(session));
    } finally {
      await session.endSession();
    }
  }

  async createConversation({ ownerId, sourceType, title = '' }) {
    requireString(ownerId, 'ownerId');
    if (!['jira', 'text'].includes(sourceType) || typeof title !== 'string' || title.length > 200) {
      throw new PersistenceError('INVALID_INPUT', 'Invalid conversation source or title');
    }
    const now = new Date();
    const conversation = {
      conversationId: randomUUID(), ownerId, sourceType, title, status: 'active',
      version: 0, messageSequence: 0, leaseFence: 0, createdAt: now, updatedAt: now
    };
    await this.conversations.insertOne(conversation);
    return conversation;
  }

  async getConversation({ ownerId, conversationId }) {
    const conversation = await this.conversations.findOne(scope(ownerId, conversationId), { projection: { _id: 0, lease: 0 } });
    if (!conversation) throw new PersistenceError('NOT_FOUND', 'Conversation not found');
    return conversation;
  }

  async listConversations({ ownerId, limit = 20, cursor }) {
    requireString(ownerId, 'ownerId');
    const after = pagination(limit, cursor);
    const filter = { ownerId };
    if (after) filter.$or = [
      { updatedAt: { $lt: after.date } },
      { updatedAt: after.date, conversationId: { $lt: after.id } }
    ];
    const records = await this.conversations.find(filter, { projection: { _id: 0, lease: 0 } })
      .sort({ updatedAt: -1, conversationId: -1 }).limit(limit + 1).toArray();
    const hasMore = records.length > limit;
    const items = records.slice(0, limit);
    return { items, nextCursor: hasMore ? nextCursor(items.at(-1), 'updatedAt', 'conversationId') : null };
  }

  async listExecutions({ ownerId, conversationId, limit = 20, cursor }) {
    const scoped = scope(ownerId, conversationId);
    await this.getConversation(scoped);
    const after = pagination(limit, cursor);
    const filter = { ...scoped };
    if (after) filter.$or = [
      { createdAt: { $lt: after.date } },
      { createdAt: after.date, executionId: { $lt: after.id } }
    ];
    const records = await this.executions.find(filter, {
      projection: { _id: 0, request: 0, result: 0, requestHash: 0, idempotencyKey: 0 }
    }).sort({ createdAt: -1, executionId: -1 }).limit(limit + 1).toArray();
    const hasMore = records.length > limit;
    const items = records.slice(0, limit);
    return { items, nextCursor: hasMore ? nextCursor(items.at(-1), 'createdAt', 'executionId') : null };
  }

  async listMessages({ ownerId, conversationId, limit = 20, cursor }) {
    const scoped = scope(ownerId, conversationId);
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
      throw new PersistenceError('INVALID_INPUT', 'Page size must be between 1 and 100');
    }
    const before = cursor === undefined ? null : Number(cursor);
    if (before !== null && (!Number.isSafeInteger(before) || before < 1 || String(before) !== String(cursor))) {
      throw new PersistenceError('INVALID_INPUT', 'Invalid message cursor');
    }
    await this.getConversation(scoped);
    const filter = { ...scoped };
    if (before !== null) filter.sequence = { $lt: before };
    const records = await this.messages.find(filter, { projection: { _id: 0 } })
      .sort({ sequence: -1 }).limit(limit + 1).toArray();
    const hasMore = records.length > limit;
    const items = records.slice(0, limit).map(record => ({
      memoryRecordId: record.memoryRecordId, executionId: record.executionId, sequence: record.sequence,
      role: record.role, content: record.message.data.content, createdAt: record.createdAt
    }));
    return { items: items.reverse(), nextCursor: hasMore ? String(records[limit - 1].sequence) : null };
  }

  async reviewCase({ ownerId, conversationId, executionId, caseRecordId, idempotencyKey, review }) {
    const scoped = scope(ownerId, conversationId);
    requireString(executionId, 'executionId');
    requireString(idempotencyKey, 'idempotencyKey');
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(caseRecordId || '')) {
      throw new PersistenceError('INVALID_INPUT', 'A valid case ID is required');
    }
    const requestHash = createHash('sha256').update(stableJson(review)).digest('hex');
    return this.transaction(async session => {
      const filter = { ...scoped, executionId, caseRecordId, idempotencyKey };
      const existing = await this.feedback.findOne(filter, { session, projection: { _id: 0 } });
      if (existing) {
        if (existing.requestHash !== requestHash) throw new PersistenceError('IDEMPOTENCY_CONFLICT', 'Idempotency key was already used with different input');
        return { created: false, event: existing };
      }
      const execution = await this.executions.findOne({ ...scoped, executionId }, { session });
      if (!execution) throw new PersistenceError('NOT_FOUND', 'Execution not found');
      if (execution.status !== 'completed') throw new PersistenceError('EXECUTION_CONFLICT', 'Execution is not completed');
      const previous = caseState(execution, caseRecordId);
      if (previous.caseVersion !== review.expectedCaseVersion || previous.reviewVersion !== review.expectedReviewVersion) {
        throw new PersistenceError('VERSION_CONFLICT', 'Test case or review version has changed');
      }
      let currentCase = previous.currentCase;
      if (review.action === 'edit') {
        try {
          currentCase = {
            ...previous.currentCase,
            ...normalizeCaseFields({ ...review.editedCase, sourceCitations: previous.currentCase.sourceCitations }, previous.currentCase.sourceCitations)
          };
        } catch (error) {
          if (error instanceof GenerationError) throw new PersistenceError('INVALID_INPUT', error.message);
          throw error;
        }
      }
      const next = {
        caseVersion: previous.caseVersion + (review.action === 'edit' ? 1 : 0),
        reviewVersion: previous.reviewVersion + 1,
        status: review.action === 'edit' ? 'pending' : review.action === 'approve' ? 'approved' : 'rejected',
        currentCase
      };
      const event = {
        ...filter, feedbackId: randomUUID(), requestHash, action: review.action,
        feedback: review.feedback, actor: ownerId, previousCaseVersion: previous.caseVersion,
        caseVersion: next.caseVersion, reviewVersion: next.reviewVersion,
        status: next.status, currentCase: next.currentCase, createdAt: new Date()
      };
      if (review.action === 'edit') event.previousCase = previous.currentCase;
      ensureSize(event, MAX_MESSAGE_BYTES);
      ensureSize({ ...execution, caseStates: { ...execution.caseStates, [caseRecordId]: next } });
      await this.executions.updateOne({ _id: execution._id }, { $set: { [`caseStates.${caseRecordId}`]: next } }, { session });
      await this.feedback.insertOne(event, { session });
      return { created: true, event };
    });
  }

  async listReviews({ ownerId, conversationId, executionId, limit = 20, cursor }) {
    const scoped = scope(ownerId, conversationId);
    await this.getExecution({ ...scoped, executionId });
    const after = pagination(limit, cursor);
    const filter = { ...scoped, executionId };
    if (after) filter.$or = [
      { createdAt: { $lt: after.date } },
      { createdAt: after.date, feedbackId: { $lt: after.id } }
    ];
    const records = await this.feedback.find(filter, { projection: { _id: 0, ownerId: 0, idempotencyKey: 0, requestHash: 0 } })
      .sort({ createdAt: -1, feedbackId: -1 }).limit(limit + 1).toArray();
    const items = records.slice(0, limit);
    return { items, nextCursor: records.length > limit ? nextCursor(items.at(-1), 'createdAt', 'feedbackId') : null };
  }

  async startExecution({ ownerId, conversationId, idempotencyKey, request, leaseMs = 120000 }) {
    const scoped = scope(ownerId, conversationId);
    requireString(idempotencyKey, 'idempotencyKey');
    leaseDuration(leaseMs);
    const serialized = stableJson(request);
    const requestHash = createHash('sha256').update(serialized).digest('hex');
    ensureSize({ request });
    const executionId = randomUUID();
    const token = randomUUID();

    return this.transaction(async session => {
      const conversation = await this.conversations.findOne(scoped, { session });
      if (!conversation) throw new PersistenceError('NOT_FOUND', 'Conversation not found');
      const existing = await this.executions.findOne({ ...scoped, idempotencyKey }, { session, projection: { _id: 0 } });
      if (existing) {
        if (existing.requestHash !== requestHash) {
          throw new PersistenceError('IDEMPOTENCY_CONFLICT', 'Idempotency key was already used with different input');
        }
        return { execution: existing, created: false };
      }

      let revision;
      if (request.parentExecutionId) {
        const parent = await this.executions.findOne({ ...scoped, executionId: request.parentExecutionId }, { session });
        if (!parent || parent.status !== 'completed') throw new PersistenceError('NOT_FOUND', 'Completed parent execution not found');
        if (parent.request.sourceType !== request.sourceType ||
            (request.sourceType === 'text' ? parent.request.query !== request.query : parent.request.storyKey !== request.storyKey)) {
          throw new PersistenceError('INVALID_INPUT', 'Revision must use the parent story');
        }
        const events = await this.feedback.find({
          ...scoped, executionId: request.parentExecutionId, feedbackId: { $in: request.feedbackIds }
        }, { session, projection: { _id: 0 } }).toArray();
        if (events.length !== request.feedbackIds.length) throw new PersistenceError('NOT_FOUND', 'Selected feedback not found');
        const byId = new Map(events.map(event => [event.feedbackId, event]));
        const versions = new Map(request.expectedVersions.map(version => [version.caseRecordId, version]));
        if (versions.size !== request.expectedVersions.length ||
            versions.size !== new Set(events.map(event => event.caseRecordId)).size) {
          throw new PersistenceError('INVALID_INPUT', 'Expected versions must match selected feedback cases');
        }
        const selected = request.feedbackIds.map(feedbackId => {
          const event = byId.get(feedbackId);
          const state = caseState(parent, event.caseRecordId);
          const expected = versions.get(event.caseRecordId);
          if (!expected || expected.caseVersion !== state.caseVersion || expected.reviewVersion !== state.reviewVersion ||
              event.caseVersion !== state.caseVersion) {
            throw new PersistenceError('VERSION_CONFLICT', 'Selected feedback or test case version has changed');
          }
          return {
            feedbackId, caseRecordId: event.caseRecordId, action: event.action,
            feedback: event.feedback, caseVersion: state.caseVersion, reviewVersion: state.reviewVersion,
            currentCase: state.currentCase
          };
        });
        revision = { parentExecutionId: request.parentExecutionId, iteration: (parent.revision?.iteration || 0) + 1, selected };
        ensureSize(revision);
        await this.executions.updateOne({ _id: parent._id }, { $inc: { revisionFence: 1 } }, { session });
      }

      const previous = await this.conversations.findOneAndUpdate(
        {
          ...scoped,
          status: 'active',
          $expr: {
            $or: [
              { $eq: [{ $type: '$lease' }, 'missing'] },
              { $lte: ['$lease.expiresAt', '$$NOW'] }
            ]
          }
        },
        [{
          $set: {
            leaseFence: { $add: [{ $ifNull: ['$leaseFence', 0] }, 1] },
            lease: {
              executionId: { $literal: executionId },
              token: { $literal: token },
              fence: { $add: [{ $ifNull: ['$leaseFence', 0] }, 1] },
              expiresAt: { $dateAdd: { startDate: '$$NOW', unit: 'millisecond', amount: leaseMs } }
            },
            updatedAt: '$$NOW'
          }
        }],
        { session, returnDocument: 'before' }
      );
      if (!previous) throw new PersistenceError('CONVERSATION_BUSY', 'Another execution is active');

      if (previous.lease) {
        const interrupted = await this.executions.updateOne(
          { ...scoped, executionId: previous.lease.executionId, status: 'pending' },
          { $set: { status: 'interrupted', errorCode: 'LEASE_EXPIRED', completedAt: new Date() } },
          { session }
        );
        if (interrupted.matchedCount !== 1) {
          throw new PersistenceError('EXECUTION_CONFLICT', 'Expired execution is not pending');
        }
      }
      const fence = (previous.leaseFence || 0) + 1;
      const execution = {
        ...scoped, executionId, idempotencyKey, requestHash, request,
        status: 'pending', createdAt: new Date(), ...(revision ? { revision } : {})
      };
      await this.executions.insertOne(execution, { session });
      return { execution, created: true, lease: { executionId, token, fence } };
    });
  }

  async renewLease({ ownerId, conversationId, lease, leaseMs = 120000 }) {
    leaseDuration(leaseMs);
    const result = await this.conversations.updateOne(
      activeLeaseFilter(scope(ownerId, conversationId), lease),
      [{ $set: { 'lease.expiresAt': { $dateAdd: { startDate: '$$NOW', unit: 'millisecond', amount: leaseMs } } } }]
    );
    if (result.matchedCount !== 1) throw new PersistenceError('LEASE_LOST', 'Execution lease is no longer active');
  }

  async completeExecution({ ownerId, conversationId, lease, result, messages }) {
    const scoped = scope(ownerId, conversationId);
    if (!Array.isArray(messages) || messages.length !== 2) {
      throw new PersistenceError('INVALID_INPUT', 'A completed execution requires two conversation messages');
    }
    const storedMessages = mapChatMessagesToStoredMessages(messages);
    if (storedMessages[0].type !== 'human' || storedMessages[1].type !== 'ai') {
      throw new PersistenceError('INVALID_INPUT', 'Conversation messages must be a human message followed by an AI message');
    }
    for (const message of storedMessages) ensureSize(message, MAX_MESSAGE_BYTES);
    stableJson(result);
    ensureSize({ result });

    return this.transaction(async session => {
      const conversation = await this.conversations.findOneAndUpdate(
        activeLeaseFilter(scoped, lease),
        { $inc: { version: 1, messageSequence: storedMessages.length }, $unset: { lease: '' }, $currentDate: { updatedAt: true } },
        { session, returnDocument: 'before' }
      );
      if (!conversation) throw new PersistenceError('LEASE_LOST', 'Execution lease is no longer active');
      const now = new Date();
      const records = storedMessages.map((message, index) => ({
        ...scoped, memoryRecordId: randomUUID(), executionId: lease.executionId,
        sequence: conversation.messageSequence + index + 1, role: message.type,
        message, schemaVersion: 1, createdAt: now
      }));
      const update = await this.executions.updateOne(
        { ...scoped, executionId: lease.executionId, status: 'pending' },
        { $set: { status: 'completed', result, completedAt: now } },
        { session }
      );
      if (update.matchedCount !== 1) throw new PersistenceError('EXECUTION_CONFLICT', 'Execution is not pending');
      await this.messages.insertMany(records, { session });
      return { executionId: lease.executionId, memoryRecordIds: records.map(record => record.memoryRecordId) };
    });
  }

  async failExecution({ ownerId, conversationId, lease, errorCode }) {
    const scoped = scope(ownerId, conversationId);
    if (typeof errorCode !== 'string' || !/^[A-Z0-9_]{1,60}$/.test(errorCode)) {
      throw new PersistenceError('INVALID_INPUT', 'A safe error code is required');
    }
    await this.transaction(async session => {
      const conversation = await this.conversations.updateOne(
        activeLeaseFilter(scoped, lease),
        { $unset: { lease: '' }, $inc: { version: 1 }, $currentDate: { updatedAt: true } },
        { session }
      );
      if (conversation.matchedCount !== 1) throw new PersistenceError('LEASE_LOST', 'Execution lease is no longer active');
      const execution = await this.executions.updateOne(
        { ...scoped, executionId: lease.executionId, status: 'pending' },
        { $set: { status: 'failed', errorCode, completedAt: new Date() } },
        { session }
      );
      if (execution.matchedCount !== 1) throw new PersistenceError('EXECUTION_CONFLICT', 'Execution is not pending');
    });
  }

  async recoverExpiredExecution({ ownerId, conversationId, executionId }) {
    const scoped = scope(ownerId, conversationId);
    requireString(executionId, 'executionId');
    return this.transaction(async session => {
      const conversation = await this.conversations.updateOne(
        { ...scoped, 'lease.executionId': executionId, $expr: { $lte: ['$lease.expiresAt', '$$NOW'] } },
        { $unset: { lease: '' }, $inc: { version: 1 }, $currentDate: { updatedAt: true } },
        { session }
      );
      if (conversation.matchedCount !== 1) return false;
      const execution = await this.executions.updateOne(
        { ...scoped, executionId, status: 'pending' },
        { $set: { status: 'interrupted', errorCode: 'LEASE_EXPIRED', completedAt: new Date() } },
        { session }
      );
      if (execution.matchedCount !== 1) throw new PersistenceError('EXECUTION_CONFLICT', 'Execution is not pending');
      return true;
    });
  }

  async getExecution({ ownerId, conversationId, executionId }) {
    const scoped = scope(ownerId, conversationId);
    requireString(executionId, 'executionId');
    const execution = await this.executions.findOne({ ...scoped, executionId }, { projection: { _id: 0 } });
    if (!execution) throw new PersistenceError('NOT_FOUND', 'Execution not found');
    return execution;
  }

  async pendingMetrics({ ownerId }) {
    requireString(ownerId, 'ownerId');
    const filter = { ownerId, status: 'pending' };
    const [count, oldest, expiredLeases] = await Promise.all([
      this.executions.countDocuments(filter, { maxTimeMS: 3000 }),
      this.executions.findOne(filter, { sort: { createdAt: 1 }, projection: { createdAt: 1 }, maxTimeMS: 3000 }),
      this.conversations.countDocuments({
        ownerId, 'lease.expiresAt': { $type: 'date' }, $expr: { $lte: ['$lease.expiresAt', '$$NOW'] }
      }, { maxTimeMS: 3000 })
    ]);
    return { count, oldestAgeMs: oldest ? Math.max(0, Date.now() - oldest.createdAt.getTime()) : null, expiredLeases };
  }

  async getMemoryWindow({ ownerId, conversationId, limit = 20 }) {
    const scoped = scope(ownerId, conversationId);
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_HISTORY_MESSAGES) {
      throw new PersistenceError('INVALID_INPUT', `History limit must be between 1 and ${MAX_HISTORY_MESSAGES}`);
    }
    await this.getConversation(scoped);
    const records = await this.messages.find(scoped).sort({ sequence: -1 }).limit(limit + 1).toArray();
    const truncated = records.length > limit;
    return {
      messages: mapStoredMessagesToChatMessages(records.slice(0, limit).reverse().map(record => record.message)),
      truncated
    };
  }
}
