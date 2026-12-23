import { AIMessage, HumanMessage } from '@langchain/core/messages';
import { ObjectId } from 'mongodb';
import { GenerationError } from './langchainGeneration.js';
import { PersistenceError } from './repositories/PersistenceRepository.js';

function normalizeResult(value, seen = new Set()) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean' ||
      (typeof value === 'number' && Number.isFinite(value))) return value;
  if (value instanceof ObjectId) return value.toHexString();
  if (value instanceof Date && !Number.isNaN(value.valueOf())) return value.toISOString();
  if (value && (Array.isArray(value) || Object.getPrototypeOf(value) === Object.prototype)) {
    if (seen.has(value)) throw new PersistenceError('INVALID_INPUT', 'Generation result contains a cycle');
    seen.add(value);
    const result = Array.isArray(value)
      ? Array.from(value, item => normalizeResult(item, seen))
      : Object.fromEntries(Object.entries(value).map(([key, item]) => [key, normalizeResult(item, seen)]));
    seen.delete(value);
    return result;
  }
  throw new PersistenceError('INVALID_INPUT', 'Generation result contains an unsupported value');
}

export class ConversationService {
  constructor({ repository, generator, leaseMs = 120000 }) {
    this.repository = repository;
    this.generator = generator;
    this.leaseMs = leaseMs;
  }

  async execute({ ownerId, conversationId, idempotencyKey, request, observe }) {
    const scoped = { ownerId, conversationId };
    const conversation = await this.repository.getConversation(scoped);
    if (conversation.sourceType !== request.sourceType) {
      throw new GenerationError('INVALID_INPUT', 'Source type does not match the conversation');
    }
    const started = await this.repository.startExecution({ ...scoped, idempotencyKey, request, leaseMs: this.leaseMs });
    if (!started.created) {
      if (started.execution.status === 'pending') {
        await this.repository.recoverExpiredExecution({ ...scoped, executionId: started.execution.executionId });
      }
      return { created: false, execution: await this.repository.getExecution({ ...scoped, executionId: started.execution.executionId }) };
    }

    const lease = started.lease;
    const timed = async (stage, work) => {
      const startedAt = performance.now();
      try {
        const result = await work();
        observe?.({ stage, status: 'succeeded', durationMs: Math.round(performance.now() - startedAt) }, lease.executionId);
        return result;
      } catch (error) {
        observe?.({ stage, status: 'failed', durationMs: Math.round(performance.now() - startedAt) }, lease.executionId);
        throw error;
      }
    };
    let renewal = null;
    let renewalError = null;
    const timer = setInterval(() => {
      if (!renewal && !renewalError) {
        renewal = this.repository.renewLease({ ...scoped, lease, leaseMs: this.leaseMs })
          .catch(error => { renewalError = error; })
          .finally(() => { renewal = null; });
      }
    }, Math.max(500, Math.floor(this.leaseMs / 3)));
    timer.unref();
    let commitAttempted = false;
    try {
      const history = await timed('memory_read', () => this.repository.getMemoryWindow(scoped));
      const generated = await timed('generation', () => this.generator.generate({
        ...request,
        feedback: started.execution.revision?.selected.map(({ feedbackId, action, feedback, caseVersion, currentCase }) => ({
          feedbackId, action, feedback, caseVersion, testCase: currentCase
        })) || [],
        history: history.messages, historyTruncated: history.truncated,
        observe: event => observe?.(event, lease.executionId)
      }));
      clearInterval(timer);
      if (renewal) await renewal;
      if (renewalError) throw renewalError;
      const result = normalizeResult(generated);
      const userMessage = request.sourceType === 'text' ? request.query : JSON.stringify(result.sourceStory);
      commitAttempted = true;
      await timed('memory_write', () => this.repository.completeExecution({
        ...scoped, lease, result,
        messages: [new HumanMessage(userMessage), new AIMessage(JSON.stringify(result.response))]
      }));
      return { created: true, execution: await this.repository.getExecution({ ...scoped, executionId: lease.executionId }) };
    } catch (error) {
      clearInterval(timer);
      if (renewal) await renewal;
      if (commitAttempted) {
        const execution = await this.repository.getExecution({ ...scoped, executionId: lease.executionId });
        if (execution.status === 'completed') return { created: true, execution };
        const uncertain = new PersistenceError('COMMIT_UNCERTAIN', 'Execution outcome could not be confirmed; check its status');
        uncertain.executionId = lease.executionId;
        throw uncertain;
      }
      const code = error instanceof GenerationError || error instanceof PersistenceError ? error.code : 'GENERATION_FAILED';
      try {
        await this.repository.failExecution({ ...scoped, lease, errorCode: code });
      } catch (storageError) {
        if (storageError.code === 'LEASE_LOST') {
          await this.repository.recoverExpiredExecution({ ...scoped, executionId: lease.executionId });
        } else {
          throw new PersistenceError('STORAGE_UNAVAILABLE', 'Failed to record execution failure');
        }
      }
      error.executionId = lease.executionId;
      throw error;
    } finally {
      clearInterval(timer);
    }
  }
}
