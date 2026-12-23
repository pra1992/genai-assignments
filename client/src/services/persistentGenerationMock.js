const conversations = [];
const executions = new Map();
const reviews = new Map();

const copy = value => structuredClone(value);
const id = () => crypto.randomUUID();
const delay = () => new Promise(resolve => setTimeout(resolve, 100));

export function resetMockData() {
  conversations.length = 0;
  executions.clear();
  reviews.clear();
}

export class MockError extends Error {
  constructor(code, message, retryable = false) {
    super(message);
    this.code = code;
    this.retryable = retryable;
    this.correlationId = id();
  }
}

function checkScenario(scenario, operation) {
  if (scenario === 'expired') throw new MockError('NOT_FOUND', 'Mock conversation is unavailable.');
  if (scenario === 'failed') throw new MockError('STORAGE_UNAVAILABLE', 'Mock service is unavailable. Try again.', true);
  if (scenario === 'rate-limit') throw new MockError('RATE_LIMITED', 'Mock rate limit reached. Try again in 5 seconds.', true);
  if (scenario === 'conflict' && operation === 'review') {
    throw new MockError('VERSION_CONFLICT', 'Mock review version conflict. Reload the execution.');
  }
}

function getConversation(conversationId) {
  const conversation = conversations.find(item => item.conversationId === conversationId);
  if (!conversation) throw new MockError('NOT_FOUND', 'Mock conversation is unavailable.');
  return conversation;
}

function getExecution(conversationId, executionId) {
  getConversation(conversationId);
  const execution = (executions.get(conversationId) || []).find(item => item.executionId === executionId);
  if (!execution) throw new MockError('NOT_FOUND', 'Mock execution is unavailable.');
  return execution;
}

function page(items, cursor, limit = 10) {
  const start = cursor ? Number(cursor) : 0;
  const selected = items.slice(start, start + limit);
  return { items: copy(selected), nextCursor: start + limit < items.length ? String(start + limit) : null };
}

function makeCase(index, revision) {
  return {
    caseRecordId: id(), testCaseId: `TC_MOCK_${String(index + 1).padStart(3, '0')}`,
    testCaseTitle: revision ? `Mock revision scenario ${index + 1}` : `Mock form scenario ${index + 1}`,
    module: 'Demo', testCaseDescription: 'Synthetic example for preview only.',
    preconditions: 'The demo form is available.',
    testSteps: '1. Open the form\r\n2. Enter sample data\r\n3. Check the fields\r\n4. Submit the form\r\n5. Inspect the result',
    expectedResults: 'The demo result is displayed.', priority: 'P2', testType: 'Functional',
    sourceCitations: [], linkedUserStories: []
  };
}

export const persistentGenerationMock = {
  async listConversations(cursor) {
    await delay();
    const result = page(conversations, cursor);
    return { conversations: result.items, nextCursor: result.nextCursor };
  },
  async createConversation({ sourceType, title = '' }) {
    await delay();
    const conversation = { conversationId: id(), sourceType, title, createdAt: new Date().toISOString() };
    conversations.unshift(conversation);
    executions.set(conversation.conversationId, []);
    return { conversation: copy(conversation) };
  },
  async getConversation(conversationId) {
    await delay();
    return { conversation: copy(getConversation(conversationId)), messages: [], nextCursor: null };
  },
  async listExecutions(conversationId, cursor) {
    await delay();
    getConversation(conversationId);
    const result = page(executions.get(conversationId), cursor);
    return { executions: result.items, nextCursor: result.nextCursor };
  },
  async getExecution(conversationId, executionId, cursor) {
    await delay();
    const execution = getExecution(conversationId, executionId);
    const result = page(reviews.get(executionId) || [], cursor);
    return { execution: copy(execution), reviews: result.items, reviewsNextCursor: result.nextCursor };
  },
  async generate(conversationId, request, scenario = 'normal') {
    await delay();
    getConversation(conversationId);
    checkScenario(scenario, 'generation');
    if (scenario === 'no-context' && request.mode === 'rag' && request.sourceType === 'text') {
      throw new MockError('NO_RAG_CONTEXT', 'No mock references found. Choose a different story or explicitly select baseline.');
    }
    let revision;
    if (request.parentExecutionId) {
      const parent = getExecution(conversationId, request.parentExecutionId);
      const selected = (reviews.get(parent.executionId) || []).filter(review => request.feedbackIds.includes(review.feedbackId));
      if (selected.length !== request.feedbackIds.length || selected.some(review => {
        const state = parent.currentCases.find(item => item.currentCase.caseRecordId === review.caseRecordId);
        const expected = request.expectedVersions.find(item => item.caseRecordId === review.caseRecordId);
        return !state || !expected || state.caseVersion !== expected.caseVersion ||
          state.reviewVersion !== expected.reviewVersion || review.caseVersion !== state.caseVersion;
      })) throw new MockError('VERSION_CONFLICT', 'Mock feedback is no longer current. Reload the execution.');
      revision = { parentExecutionId: parent.executionId, iteration: (parent.revision?.iteration || 0) + 1, selected: copy(selected) };
    }
    const cases = Array.from({ length: request.countMode === 'custom' ? request.count : 3 },
      (_, index) => makeCase(index, revision));
    const execution = {
      executionId: id(), conversationId, status: 'completed', createdAt: new Date().toISOString(),
      request: copy(request), ...(revision ? { revision } : {}),
      result: {
        response: { newTestCases: cases },
        generation: { provider: scenario === 'fallback' ? 'openai' : 'groq', model: 'mock-model',
          fallbackUsed: scenario === 'fallback', mode: request.mode },
        context: { available: request.mode === 'rag' && scenario !== 'no-context',
          warnings: scenario === 'no-context' && request.mode === 'rag' ? ['NO_MATCHING_TEST_CASES'] : [] },
        timestamp: new Date().toISOString()
      },
      currentCases: cases.map(item => ({ caseVersion: 1, reviewVersion: 0, status: 'pending', currentCase: item }))
    };
    executions.get(conversationId).unshift(execution);
    reviews.set(execution.executionId, []);
    return { execution: copy(execution) };
  },
  async review(conversationId, executionId, caseRecordId, review, scenario = 'normal') {
    await delay();
    checkScenario(scenario, 'review');
    const execution = getExecution(conversationId, executionId);
    const state = execution.currentCases.find(item => item.currentCase.caseRecordId === caseRecordId);
    if (!state) throw new MockError('NOT_FOUND', 'Mock case is unavailable.');
    if (state.caseVersion !== review.expectedCaseVersion || state.reviewVersion !== review.expectedReviewVersion) {
      throw new MockError('VERSION_CONFLICT', 'Mock review version conflict. Reload the execution.');
    }
    if (review.action === 'edit') {
      state.currentCase = { ...state.currentCase, ...review.editedCase,
        testSteps: review.editedCase.testSteps.map((step, index) => `${index + 1}. ${step.replace(/^\d+[.)]\s*/, '')}`).join('\r\n') };
      state.caseVersion++;
    }
    state.reviewVersion++;
    state.status = review.action === 'edit' ? 'pending' : review.action === 'approve' ? 'approved' : 'rejected';
    const event = { feedbackId: id(), caseRecordId, action: review.action, feedback: review.feedback || '',
      caseVersion: state.caseVersion, reviewVersion: state.reviewVersion, status: state.status,
      currentCase: copy(state.currentCase), createdAt: new Date().toISOString() };
    reviews.get(executionId).unshift(event);
    return { review: copy(event) };
  }
};
