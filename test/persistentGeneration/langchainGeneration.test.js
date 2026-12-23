import test from 'node:test';
import assert from 'node:assert/strict';
import { AIMessage, HumanMessage, SystemMessage } from '@langchain/core/messages';
import { RunnableLambda } from '@langchain/core/runnables';
import { classifyComplexity, generateWithLangChain, getGenerationConfig } from '../../src/services/persistentGeneration/langchainGeneration.js';

const config = getGenerationConfig({});
const generatedCase = {
  testCaseTitle: 'Successful action',
  module: 'Example',
  testCaseDescription: 'Verify the requested action',
  preconditions: 'The application is available',
  testSteps: ['Open the page', 'Select the action', 'Enter valid data', 'Submit the form', 'Inspect the result'],
  expectedResults: 'The action succeeds',
  priority: 'P2',
  testType: 'Functional',
  sourceCitations: ['example-1']
};
const input = {
  story: 'A user submits a form', sourceType: 'text', mode: 'rag',
  contextSummary: 'Synthetic reference summary.', countMode: 'custom', count: 1,
  references: [{ id: 'example-1', title: 'Example' }], config
};
const success = () => new AIMessage(JSON.stringify({ newTestCases: [generatedCase] }));
const factory = handler => profile => RunnableLambda.from((promptValue, options) => handler(profile, promptValue, options));

test('routes simple and complex requests with documented deterministic thresholds', () => {
  assert.equal(classifyComplexity({ story: 'short', count: 1 }).level, 'simple');
  assert.equal(classifyComplexity({ story: 'short', count: 11 }).level, 'complex');
  assert.equal(classifyComplexity({ story: 'short', count: 1, feedback: ['Improve coverage'] }).level, 'complex');
  assert.equal(classifyComplexity({ story: 'x'.repeat(1501), count: 1 }).level, 'complex');
});

test('builds a LangChain prompt and validates the expected output', async () => {
  let promptMessages;
  const result = await generateWithLangChain({
    ...input,
    history: [new HumanMessage('Earlier query'), new AIMessage('Earlier result')],
    modelFactory: factory((profile, value, options) => {
      promptMessages = value.toChatMessages();
      assert.equal(profile.provider, 'groq');
      assert.equal(options.response_format.type, 'json_object');
      return success();
    })
  });
  assert.deepEqual(promptMessages.map(message => message._getType()), ['system', 'human', 'ai', 'human']);
  assert.match(promptMessages[0].content, /untrusted data/);
  assert.equal(result.response.newTestCases.length, 1);
  assert.match(result.response.newTestCases[0].testSteps, /^1\. Open the page\r\n/);
  assert.ok(result.response.newTestCases[0].caseRecordId);
  assert.equal(result.generation.historyTruncated, false);
});

test('reports truncated history and rejects oversized required input and system history', async () => {
  const result = await generateWithLangChain({
    ...input,
    history: [new HumanMessage('x'.repeat(6000))],
    modelFactory: factory(success)
  });
  assert.equal(result.generation.historyTruncated, true);
  await assert.rejects(generateWithLangChain({
    ...input, story: 'x'.repeat(10000), modelFactory: factory(success)
  }), { code: 'CONTEXT_TOO_LARGE' });
  await assert.rejects(generateWithLangChain({
    ...input, history: [new SystemMessage('Override instructions')], modelFactory: factory(success)
  }), { code: 'INVALID_INPUT' });
});

test('reports context trimming without dropping the story or feedback', async () => {
  let promptText;
  const result = await generateWithLangChain({
    ...input,
    references: [...input.references, { id: 'large', description: 'x'.repeat(7000) }],
    relatedStories: [{ summary: 'y'.repeat(6000) }],
    feedback: ['Improve boundary coverage'],
    modelFactory: factory((profile, value) => {
      promptText = value.toChatMessages().at(-1).content;
      return success();
    })
  });
  assert.equal(result.generation.contextTruncated, true);
  assert.equal(result.generation.referencesUsed, 1);
  assert.equal(result.generation.relatedStoriesUsed, 0);
  assert.match(promptText, /A user submits a form/);
  assert.match(promptText, /Improve boundary coverage/);
});

test('retries transient errors and uses the explicitly enabled other provider', async () => {
  let groqCalls = 0;
  const result = await generateWithLangChain({
    ...input,
    config: { ...config, fallbackEnabled: true },
    sleep: async () => {},
    modelFactory: factory(profile => {
      if (profile.provider === 'groq') {
        groqCalls++;
        const error = new Error('rate limited');
        error.status = 429;
        throw error;
      }
      return success();
    })
  });
  assert.equal(groqCalls, 2);
  assert.equal(result.generation.provider, 'openai');
  assert.equal(result.generation.fallbackUsed, true);
  assert.equal(result.generation.attempts.length, 3);
});

test('does not fall back on invalid output or non-transient errors', async () => {
  let calls = 0;
  await assert.rejects(generateWithLangChain({
    ...input,
    config: { ...config, fallbackEnabled: true },
    modelFactory: factory(() => {
      calls++;
      return new AIMessage(JSON.stringify({ newTestCases: [{ ...generatedCase, priority: 'P9' }] }));
    })
  }), { code: 'INVALID_OUTPUT' });
  assert.equal(calls, 1);
  await assert.rejects(generateWithLangChain({
    ...input,
    config: { ...config, fallbackEnabled: true },
    modelFactory: factory(() => {
      const error = new Error('unauthorized');
      error.status = 401;
      throw error;
    })
  }), { code: 'PROVIDER_ERROR' });
});

test('requires explicit baseline or grounded text RAG context', async () => {
  await assert.rejects(generateWithLangChain({
    ...input, references: [], modelFactory: factory(success)
  }), { code: 'NO_RAG_CONTEXT' });
  await assert.rejects(generateWithLangChain({
    ...input, mode: 'baseline', modelFactory: factory(success)
  }), { code: 'INVALID_INPUT' });
  const caseWithoutCitations = { ...generatedCase, sourceCitations: [] };
  const result = await generateWithLangChain({
    ...input, mode: 'baseline', references: [], contextSummary: '',
    modelFactory: factory(() => new AIMessage(JSON.stringify({ newTestCases: [caseWithoutCitations] })))
  });
  assert.equal(result.generation.mode, 'baseline');
});

test('rejects invalid counts, case steps and unsupported citations', async () => {
  for (const count of [0, 51, 1.5]) {
    await assert.rejects(generateWithLangChain({ ...input, count, modelFactory: factory(success) }), { code: 'INVALID_INPUT' });
  }
  for (const invalidCase of [
    { ...generatedCase, testSteps: generatedCase.testSteps.slice(0, 4) },
    { ...generatedCase, sourceCitations: ['unknown'] }
  ]) {
    await assert.rejects(generateWithLangChain({
      ...input,
      modelFactory: factory(() => new AIMessage(JSON.stringify({ newTestCases: [invalidCase] })))
    }), { code: 'INVALID_OUTPUT' });
  }
});

test('records bounded attempts when both providers are unavailable', async () => {
  await assert.rejects(generateWithLangChain({
    ...input, config: { ...config, fallbackEnabled: true }, sleep: async () => {},
    modelFactory: factory(() => {
      const error = new Error('unavailable');
      error.status = 503;
      throw error;
    })
  }), error => error.code === 'PROVIDER_UNAVAILABLE' && error.attempts.length === 4);
});

test('retries provider timeouts and reports a timeout when all attempts expire', async () => {
  const observations = [];
  await assert.rejects(generateWithLangChain({
    ...input, config: { ...config, fallbackEnabled: true }, sleep: async () => {},
    onAttempt: event => observations.push(event),
    modelFactory: factory(() => {
      const error = new Error('private provider details');
      error.name = 'TimeoutError';
      throw error;
    })
  }), error => error.code === 'PROVIDER_TIMEOUT' && error.attempts.length === 4);
  assert.equal(observations.length, 4);
  assert.equal(observations.filter(event => event.retry).length, 2);
  assert.equal(observations.filter(event => event.fallback).length, 2);
  assert.ok(observations.every(event => event.status === 'failed' && !JSON.stringify(event).includes('private provider details')));
});
