import assert from 'node:assert/strict'
import { once } from 'node:events'
import { AddressInfo } from 'node:net'
import test from 'node:test'
import express from 'express'
import { AIMessage, BaseMessage } from '@langchain/core/messages'
import { ChatGroq } from '@langchain/groq'
import { ChatOpenAI } from '@langchain/openai'
import { ChatAnthropic } from '@langchain/anthropic'
import { classifyProviderError, ProviderError } from '../src/llm/errors'
import { createChatModel, groqSdkBaseUrl, LangChainClient } from '../src/llm/langchainClient'
import { GroqClient } from '../src/llm/groqClient'
import { loadModelRegistry, ModelConfig } from '../src/llm/modelRegistry'
import { GenerationMetrics } from '../src/observability/generationMetrics'
import { createRoutedGenerateRouter } from '../src/routes/routedGenerate'
import { GenerationService } from '../src/services/generationService'

const model: ModelConfig = {
  id: 'groq', provider: 'groq', modelId: 'test-model', enabled: true, approved: true,
  approvedDataClassifications: ['internal'], tiers: ['simple', 'complex'],
  contextWindowTokens: 20000, maxOutputTokens: 1000, costRank: 1, priority: 1
}
const env = { groq_API_KEY: 'test-key', OPENAI_API_KEY: 'test-openai', ANTHROPIC_API_KEY: 'test-anthropic' }

test('provider factories instantiate the correct LangChain classes with retries disabled', () => {
  for (const [provider, expected] of [['groq', ChatGroq], ['openai', ChatOpenAI], ['anthropic', ChatAnthropic]] as const) {
    const client = createChatModel({ ...model, provider }, env)
    assert.ok(client instanceof expected)
    assert.equal(client.caller.maxRetries, 0)
    assert.throws(() => createChatModel({ ...model, provider }, {}), (error: unknown) =>
      error instanceof ProviderError && error.kind === 'provider_configuration')
  }
})

test('Groq base URL preserves legacy endpoint and rejects unsupported configurations', () => {
  assert.equal(groqSdkBaseUrl('https://example.test/prefix/openai/v1'), 'https://example.test/prefix')
  assert.throws(() => groqSdkBaseUrl('https://example.test/custom/v1'), /to end with/)
  assert.throws(() => groqSdkBaseUrl('https://user:password@example.test/openai/v1'), /without credentials/)
})

test('all provider adapters normalize messages, model and usage without trusting model output', async () => {
  for (const provider of ['groq', 'openai', 'anthropic'] as const) {
    const selected = { ...model, provider }
    let seen: BaseMessage[] = []
    const fake = {
      async invoke(messages: BaseMessage[]) {
        seen = messages
        return new AIMessage({
          content: '{"cases":[]}',
          response_metadata: { model: 'actual-model', usage: { prompt_tokens: 17, completion_tokens: 9 } },
          usage_metadata: { input_tokens: 17, output_tokens: 9, total_tokens: 26 }
        })
      }
    }
    const client = new LangChainClient(selected, fake)
    assert.deepEqual(await client.generateTests('system instruction', 'story'), {
      content: '{"cases":[]}', model: 'actual-model', promptTokens: 17, completionTokens: 9, usageAvailable: true
    })
    assert.deepEqual(seen.map(message => message._getType()), ['system', 'human'])
    assert.deepEqual(seen.map(message => message.content), ['system instruction', 'story'])
  }
})

test('missing usage is marked unavailable and refusals are not treated as output', async () => {
  const missing = new LangChainClient(model, { async invoke() { return new AIMessage({ content: '{"cases":[]}' }) } })
  const response = await missing.generateTests('system', 'story')
  assert.equal(response.usageAvailable, false)
  assert.equal(response.promptTokens, 0)
  assert.equal(response.model, 'test-model')

  const partial = new LangChainClient(model, {
    async invoke() {
      return new AIMessage({
        content: '{"cases":[]}',
        response_metadata: { usage: { total_tokens: 3 } },
        usage_metadata: { input_tokens: 0, output_tokens: 0, total_tokens: 3 }
      })
    }
  })
  assert.equal((await partial.generateTests('system', 'story')).usageAvailable, false)

  const refusal = new LangChainClient(model, {
    async invoke() { return new AIMessage({ content: '', response_metadata: { finish_reason: 'content_filter' } }) }
  })
  await assert.rejects(refusal.generateTests('system', 'story'), (error: unknown) =>
    error instanceof ProviderError && error.kind === 'refusal')
})

test('provider error classification is typed and never exposes provider messages', () => {
  const cases: Array<[unknown, string]> = [
    [{ status: 429 }, 'rate_limit'], [{ status: 503 }, 'unavailable'],
    [{ name: 'APIConnectionError' }, 'unavailable'], [{ name: 'APIConnectionTimeoutError' }, 'timeout'],
    [{ status: 400, code: 'context_length_exceeded' }, 'context_limit'],
    [{ status: 400, type: 'invalid_request_error', apiMessage: 'prompt is too long: 300 tokens > 200 maximum' }, 'context_limit'],
    [{ status: 400, type: 'invalid_request_error', apiMessage: 'invalid input' }, 'invalid_request'],
    [{ status: 401 }, 'provider_configuration'], [{ status: 403 }, 'provider_configuration'],
    [{ status: 404, code: 'model_not_found' }, 'provider_configuration'],
    [{ status: 429, code: 'insufficient_quota' }, 'provider_configuration'],
    [{ status: 400, code: 'content_policy_violation' }, 'refusal'],
    [{ status: 400 }, 'invalid_request'], [{ message: 'secret-story-marker' }, 'unknown']
  ]
  for (const [input, expected] of cases) {
    const result = classifyProviderError(input)
    assert.equal(result.kind, expected)
    assert.equal(result.message.includes('secret-story-marker'), false)
  }
  const rate = classifyProviderError({ status: 429, headers: new Headers({ 'retry-after': '5' }) })
  assert.equal(rate.retryAfterSeconds, 5)
  const excessive = classifyProviderError({ status: 429, headers: new Headers({ 'retry-after': '3601' }) })
  assert.equal(excessive.retryAfterSeconds, undefined)
})

test('OpenAI and Anthropic 429 responses do not trigger hidden SDK retries', async () => {
  const app = express()
  let openaiCalls = 0
  let anthropicCalls = 0
  app.post('/v1/chat/completions', (_req, res) => {
    openaiCalls++
    res.status(429).json({ error: { message: 'busy', type: 'rate_limit_error' } })
  })
  app.post('/v1/messages', (_req, res) => {
    anthropicCalls++
    res.status(429).json({ type: 'error', error: { type: 'rate_limit_error', message: 'busy' } })
  })
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const root = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  try {
    const clients = [
      new LangChainClient({ ...model, provider: 'openai' }, new ChatOpenAI({
        apiKey: 'fake', model: 'test-model', maxRetries: 0, configuration: { baseURL: `${root}/v1` }
      })),
      new LangChainClient({ ...model, provider: 'anthropic' }, new ChatAnthropic({
        apiKey: 'fake', model: 'test-model', maxTokens: 1000, maxRetries: 0, clientOptions: { baseURL: root }
      }))
    ]
    for (const client of clients) {
      await assert.rejects(client.generateTests('system', 'story'), (error: unknown) =>
        error instanceof ProviderError && error.kind === 'rate_limit')
    }
    assert.equal(openaiCalls, 1)
    assert.equal(anthropicCalls, 1)
  } finally {
    server.close()
    await once(server, 'close')
  }
})

test('a Groq 429 is classified without SDK retries or provider error disclosure', async () => {
  const upstream = express()
  let calls = 0
  upstream.post('/openai/v1/chat/completions', (_req, res) => {
    calls++
    res.status(429).json({ error: { message: 'private upstream detail', type: 'rate_limit_error' } })
  })
  const server = upstream.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const runtimeEnv = {
    ...env, groq_API_BASE: `http://127.0.0.1:${(server.address() as AddressInfo).port}/openai/v1`
  }
  try {
    const client = new LangChainClient(model, createChatModel(model, runtimeEnv))
    await assert.rejects(client.generateTests('system', 'story'), (error: unknown) =>
      error instanceof ProviderError && error.kind === 'rate_limit' && !error.message.includes('private upstream detail'))
    assert.equal(calls, 1)
  } finally {
    server.close()
    await once(server, 'close')
  }
})

test('OpenAI and Anthropic adapters send provider-specific messages and normalize responses', async () => {
  const upstream = express()
  upstream.use(express.json())
  const received: string[] = []
  upstream.post('/v1/chat/completions', (req, res) => {
    received.push('openai')
    assert.deepEqual(req.body.messages.map((message: { role: string }) => message.role), ['system', 'user'])
    res.json({
      id: 'fake-openai', object: 'chat.completion', created: 1, model: 'actual-openai',
      choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: '{"cases":[]}' } }],
      usage: { prompt_tokens: 11, completion_tokens: 7, total_tokens: 18 }
    })
  })
  upstream.post('/v1/messages', (req, res) => {
    received.push('anthropic')
    assert.equal(req.body.system, 'system')
    assert.equal(req.body.messages[0].role, 'user')
    res.json({
      id: 'fake-anthropic', type: 'message', role: 'assistant', model: 'actual-anthropic',
      content: [{ type: 'text', text: '{"cases":[]}' }], stop_reason: 'end_turn', stop_sequence: null,
      usage: { input_tokens: 10, output_tokens: 5 }
    })
  })
  const server = upstream.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const root = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  try {
    const openai = new ChatOpenAI({
      apiKey: 'fake', model: 'test-model', maxRetries: 0,
      configuration: { baseURL: `${root}/v1` }
    })
    const anthropic = new ChatAnthropic({
      apiKey: 'fake', model: 'test-model', maxTokens: 1000, maxRetries: 0,
      clientOptions: { baseURL: root }
    })
    const first = await new LangChainClient({ ...model, provider: 'openai' }, openai).generateTests('system', 'story')
    const second = await new LangChainClient({ ...model, provider: 'anthropic' }, anthropic).generateTests('system', 'story')
    assert.equal(first.content, '{"cases":[]}')
    assert.equal(first.model, 'actual-openai')
    assert.equal(first.promptTokens, 11)
    assert.equal(first.completionTokens, 7)
    assert.equal(second.content, '{"cases":[]}')
    assert.equal(second.model, 'actual-anthropic')
    assert.equal(second.promptTokens, 10)
    assert.equal(second.completionTokens, 5)
    assert.deepEqual(received, ['openai', 'anthropic'])
  } finally {
    server.close()
    await once(server, 'close')
  }
})

test('Groq LangChain path preserves API response and uses the configured local base URL', async () => {
  const upstream = express()
  upstream.use(express.json())
  let calls = 0
  upstream.post('/openai/v1/chat/completions', (req, res) => {
    calls++
    assert.equal(req.headers.authorization, 'Bearer test-key')
    assert.equal(req.body.model, 'test-model')
    assert.deepEqual(req.body.messages.map((message: { role: string }) => message.role), ['system', 'user'])
    res.json({
      id: 'fake', object: 'chat.completion', created: 1, model: 'actual-model',
      choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: '{"cases":[]}' } }],
      usage: { prompt_tokens: 12, completion_tokens: 8, total_tokens: 20 }
    })
  })
  const upstreamServer = upstream.listen(0, '127.0.0.1')
  await once(upstreamServer, 'listening')
  const base = `http://127.0.0.1:${(upstreamServer.address() as AddressInfo).port}/openai/v1`
  const runtimeEnv = {
    ...env, groq_API_BASE: base, LLM_ROUTING_ENABLED: 'true', LLM_DATA_CLASSIFICATION: 'internal',
    LLM_MODELS: JSON.stringify([model])
  }
  const registry = loadModelRegistry(runtimeEnv)
  const app = express()
  app.use(express.json())
  const metrics = new GenerationMetrics()
  app.use('/api/generate-tests', createRoutedGenerateRouter(new GenerationService(registry, runtimeEnv, metrics), metrics))
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const response = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/generate-tests`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ storyTitle: 'Title', summary: 'Summary', acceptanceCriteria: 'Criterion' })
    })
    assert.equal(response.status, 200)
    const body = await response.json() as {
      cases: unknown[], model: string, promptTokens: number, completionTokens: number,
      routing: { provider: string, model: string, fallbackUsed: boolean, usageAvailable: boolean }
    }
    assert.deepEqual(body.cases, [])
    assert.equal(body.model, 'actual-model')
    assert.equal(body.promptTokens, 12)
    assert.equal(body.completionTokens, 8)
    assert.equal(body.routing.provider, 'groq')
    assert.equal(body.routing.model, 'actual-model')
    assert.equal(body.routing.fallbackUsed, false)
    assert.equal(body.routing.usageAvailable, true)
    assert.equal(calls, 1)

    const previous = {
      key: process.env.groq_API_KEY,
      base: process.env.groq_API_BASE,
      model: process.env.groq_MODEL
    }
    try {
      process.env.groq_API_KEY = 'test-key'
      process.env.groq_API_BASE = base
      process.env.groq_MODEL = 'test-model'
      const legacy = await new GroqClient().generateTests('system', 'story')
      assert.deepEqual(JSON.parse(legacy.content), { cases: body.cases })
      assert.equal(legacy.model, body.model)
      assert.equal(legacy.promptTokens, body.promptTokens)
      assert.equal(legacy.completionTokens, body.completionTokens)
      assert.equal(calls, 2)
    } finally {
      for (const [key, value] of [
        ['groq_API_KEY', previous.key], ['groq_API_BASE', previous.base], ['groq_MODEL', previous.model]
      ] as const) {
        if (value === undefined) delete process.env[key]
        else process.env[key] = value
      }
    }
  } finally {
    server.close()
    upstreamServer.close()
    await Promise.all([once(server, 'close'), once(upstreamServer, 'close')])
  }
})
