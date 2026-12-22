import assert from 'node:assert/strict'
import { once } from 'node:events'
import { AddressInfo } from 'node:net'
import test from 'node:test'
import express from 'express'
import { ProviderError } from '../src/llm/errors'
import { ModelResponse } from '../src/llm/langchainClient'
import { loadModelRegistry, ModelConfig } from '../src/llm/modelRegistry'
import { GenerationMetrics } from '../src/observability/generationMetrics'
import { createRoutedGenerateRouter } from '../src/routes/routedGenerate'
import { GenerationProgressSchema, GenerateRequest } from '../src/schemas'
import { GenerationError } from '../src/services/generationError'
import { GenerationService, RequestCancelled } from '../src/services/generationService'

const story: GenerateRequest = { storyTitle: 'Title', summary: 'Summary', acceptanceCriteria: 'Criterion' }
const base: ModelConfig = {
  id: 'groq', provider: 'groq', modelId: 'g', enabled: true, approved: true,
  approvedDataClassifications: ['internal'], tiers: ['simple', 'complex'],
  contextWindowTokens: 20000, maxOutputTokens: 1000, costRank: 1, priority: 1
}
const second: ModelConfig = { ...base, id: 'openai', provider: 'openai', modelId: 'o', priority: 2, contextWindowTokens: 30000 }
const third: ModelConfig = { ...base, id: 'anthropic', provider: 'anthropic', modelId: 'a', priority: 3, contextWindowTokens: 40000 }
const success: ModelResponse = { content: '{"cases":[]}', model: 'actual', promptTokens: 12, completionTokens: 7, usageAvailable: true }
const env = { groq_API_KEY: 'test', OPENAI_API_KEY: 'test', ANTHROPIC_API_KEY: 'test' }
const events: Array<Parameters<GenerationMetrics['record']>[0]> = []
class TestMetrics extends GenerationMetrics {
  record(event: Parameters<GenerationMetrics['record']>[0]): void { events.push(event) }
}

function setup(models: ModelConfig[], invoke: ConstructorParameters<typeof GenerationService>[3], deadlineMs = 45000, attemptTimeoutMs = 15000) {
  const registry = loadModelRegistry({
    ...env, LLM_ROUTING_ENABLED: 'true', LLM_DATA_CLASSIFICATION: 'internal', LLM_MODELS: JSON.stringify(models)
  })
  const metrics = new TestMetrics()
  const service = new GenerationService(registry, env, metrics, invoke, {
    deadlineMs, attemptTimeoutMs, random: () => 0, now: Date.now
  })
  return { registry, service, metrics }
}

async function request(service: GenerationService, metrics: GenerationMetrics, body: unknown = story) {
  const app = express()
  app.use(express.json())
  app.use('/api/generate-tests', createRoutedGenerateRouter(service, metrics))
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const response = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/generate-tests`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
    })
    return { status: response.status, body: await response.json() as Record<string, unknown> }
  } finally {
    server.close()
    await once(server, 'close')
  }
}

async function streamRequest(
  service: GenerationService,
  metrics: GenerationMetrics,
  check: (response: Response) => Promise<void>,
  body: unknown = story
): Promise<void> {
  const app = express()
  app.use(express.json())
  app.use('/api/generate-tests', createRoutedGenerateRouter(service, metrics))
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const response = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/generate-tests`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
      body: JSON.stringify(body), signal: AbortSignal.timeout(5000)
    })
    await check(response)
  } finally {
    server.closeAllConnections()
    server.close()
    await once(server, 'close')
  }
}

function streamEvents(text: string): Array<{ event: string; data: Record<string, unknown> }> {
  return text.split('\n\n').filter(frame => frame.startsWith('event: ')).map(frame => {
    const [event, data] = frame.split('\n')
    return { event: event.slice(7), data: JSON.parse(data.slice(6)) as Record<string, unknown> }
  })
}

test('stream delivers actual selection before provider completion and then one validated result', async () => {
  let complete: (response: ModelResponse) => void = () => {}
  let settled = false
  const { service, metrics } = setup([base], async () => new Promise<ModelResponse>(resolve => {
    complete = response => { settled = true; resolve(response) }
  }))
  await streamRequest(service, metrics, async response => {
    assert.equal(response.status, 200)
    assert.match(response.headers.get('content-type') ?? '', /text\/event-stream/)
    assert.equal(response.headers.get('x-accel-buffering'), 'no')
    const reader = response.body!.getReader()
    const first = await reader.read()
    const decoder = new TextDecoder()
    let text = decoder.decode(first.value, { stream: true })
    const selection = streamEvents(text)[0]
    assert.equal(settled, false)
    assert.equal(selection.event, 'progress')
    assert.equal(selection.data.type, 'selected')
    assert.equal(selection.data.provider, 'groq')
    assert.equal(selection.data.model, 'g')
    assert.equal(selection.data.complexity, 'simple')
    assert.equal(selection.data.attempt, 1)
    assert.equal(GenerationProgressSchema.safeParse(selection.data).success, true)
    complete(success)
    while (true) {
      const next = await reader.read()
      if (next.done) break
      text += decoder.decode(next.value, { stream: true })
    }
    const frames = streamEvents(text)
    assert.deepEqual(frames.map(frame => frame.event), ['progress', 'result'])
    assert.deepEqual(frames[1].data.cases, [])
    assert.equal(frames[1].data.model, 'actual')
  })
})

test('stream reports a switch only when the next eligible attempt starts', async () => {
  const calls: string[] = []
  const { service, metrics } = setup([base, second], async model => {
    calls.push(model.id)
    if (model.id === 'groq') throw new ProviderError('rate_limit', 429)
    return success
  })
  await streamRequest(service, metrics, async response => {
    const text = await response.text()
    const frames = streamEvents(text)
    assert.deepEqual(calls, ['groq', 'openai'])
    assert.deepEqual(frames.map(frame => frame.event), ['progress', 'progress', 'result'])
    const switched = frames[1].data
    assert.equal(switched.type, 'switching')
    assert.equal(switched.previousProvider, 'groq')
    assert.equal(switched.previousModel, 'g')
    assert.equal(switched.provider, 'openai')
    assert.equal(switched.model, 'o')
    assert.equal(switched.reason, 'rate_limit')
    assert.equal(switched.attempt, 2)
    assert.equal(GenerationProgressSchema.safeParse(switched).success, true)
    assert.equal(text.includes(story.summary), false)
    assert.equal(text.includes('Authorization'), false)
  })
})

test('stream context preflight is selection and same-model retry is not a switch', async () => {
  const skipped = setup([{ ...base, contextWindowTokens: 1100 }, second], async () => success)
  await streamRequest(skipped.service, skipped.metrics, async response => {
    const frames = streamEvents(await response.text())
    assert.equal(frames[0].data.type, 'selected')
    assert.equal(frames[0].data.provider, 'openai')
    assert.equal(frames.length, 2)
  })
  let calls = 0
  const retried = setup([base], async () => {
    if (++calls === 1) throw new ProviderError('rate_limit', 429, 0)
    return success
  })
  await streamRequest(retried.service, retried.metrics, async response => {
    const frames = streamEvents(await response.text())
    assert.equal(frames[1].data.type, 'retrying')
    assert.equal(frames[1].data.reason, 'rate_limit')
    assert.equal(GenerationProgressSchema.safeParse(frames[1].data).success, true)
    assert.equal((frames[2].data.routing as { fallbackUsed: boolean }).fallbackUsed, false)
    assert.equal(calls, 2)
  })
})

test('stream refusal and exhaustion end with a safe error and never a result', async () => {
  for (const [kind, status, code, expectedCalls] of [
    ['refusal', 422, 'CONTENT_REFUSED', 1],
    ['rate_limit', 429, 'RATE_LIMITED', 2]
  ] as const) {
    let calls = 0
    const { service, metrics } = setup([base, second], async () => {
      calls++
      throw new ProviderError(kind)
    })
    await streamRequest(service, metrics, async response => {
      assert.equal(response.status, 200)
      const frames = streamEvents(await response.text())
      const terminal = frames[frames.length - 1]
      assert.equal(terminal.event, 'error')
      assert.equal(terminal.data.status, status)
      assert.equal(terminal.data.code, code)
      assert.equal(typeof terminal.data.requestId, 'string')
      assert.equal(frames.some(frame => frame.event === 'result'), false)
      assert.equal(calls, expectedCalls)
    })
  }
})

test('stream input errors before progress retain non-2xx JSON errors and make no provider calls', async () => {
  let calls = 0
  const { service, metrics } = setup([base], async () => { calls++; return success })
  await streamRequest(service, metrics, async response => {
    assert.equal(response.status, 400)
    assert.match(response.headers.get('content-type') ?? '', /application\/json/)
    assert.equal((await response.json() as { code: string }).code, 'INVALID_REQUEST')
  }, { ...story, storyTitle: ' ' })
  assert.equal(calls, 0)
})

test('stream complex selection and overall timeout retain the actual task tier and terminal status', async () => {
  let calls = 0
  const { service, metrics } = setup([base, second], async () => {
    calls++
    return new Promise<ModelResponse>(() => {})
  }, 100, 1000)
  await streamRequest(service, metrics, async response => {
    const frames = streamEvents(await response.text())
    assert.equal(frames[0].data.type, 'selected')
    assert.equal(frames[0].data.complexity, 'complex')
    assert.deepEqual(frames.map(frame => frame.event), ['progress', 'error'])
    assert.equal(frames[1].data.status, 504)
    assert.equal(frames[1].data.code, 'GENERATION_TIMEOUT')
    assert.equal(calls, 1)
  }, { ...story, acceptanceCriteria: '1\n2\n3\n4\n5\n6' })
})

test('disconnecting a stream aborts the active provider and prevents fallback', async () => {
  let calls = 0
  let notifyAborted: () => void = () => {}
  const aborted = new Promise<void>(resolve => { notifyAborted = resolve })
  const { service, metrics } = setup([base, second], async (_model, _system, _user, signal) => {
    calls++
    return new Promise<ModelResponse>((_resolve, reject) => {
      const abort = () => { notifyAborted(); reject(new RequestCancelled()) }
      if (signal.aborted) abort()
      else signal.addEventListener('abort', abort, { once: true })
    })
  })
  await streamRequest(service, metrics, async response => {
    const reader = response.body!.getReader()
    await reader.read()
    await reader.cancel()
    await aborted
    assert.equal(calls, 1)
  })
})

test('429 switches to another provider and response identifies the actual successful model', async () => {
  events.length = 0
  const calls: string[] = []
  const { service, metrics } = setup([base, second], async model => {
    calls.push(model.id)
    if (model.id === 'groq') throw new ProviderError('rate_limit', 429)
    return success
  })
  const response = await request(service, metrics)
  assert.equal(response.status, 200)
  assert.deepEqual(calls, ['groq', 'openai'])
  const routing = response.body.routing as Record<string, unknown>
  assert.equal(routing.provider, 'openai')
  assert.equal(routing.model, 'actual')
  assert.equal(routing.fallbackReason, 'rate_limit')
  assert.equal(routing.fallbackUsed, true)
  assert.equal(routing.attemptCount, 2)
  assert.equal(events.filter(event => event.event === 'attempt').length, 2)
  assert.equal(events.filter(event => event.event === 'fallback').length, 1)
  assert.equal(JSON.stringify(events).includes(story.summary), false)
})

test('real LangChain adapters switch from mocked Groq 429 to mocked OpenAI over HTTP', async () => {
  const upstream = express()
  upstream.use(express.json())
  let groqCalls = 0
  let openaiCalls = 0
  upstream.post('/openai/v1/chat/completions', (_req, res) => {
    groqCalls++
    res.status(429).json({ error: { type: 'rate_limit_error', message: 'busy' } })
  })
  upstream.post('/v1/chat/completions', (_req, res) => {
    openaiCalls++
    res.json({
      id: 'fake', object: 'chat.completion', created: 1, model: 'actual-openai',
      choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: '{"cases":[]}' } }],
      usage: { prompt_tokens: 12, completion_tokens: 7, total_tokens: 19 }
    })
  })
  const server = upstream.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const root = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const previous = process.env.OPENAI_BASE_URL
  process.env.OPENAI_BASE_URL = `${root}/v1`
  try {
    const runtimeEnv = {
      ...env, groq_API_BASE: `${root}/openai/v1`, LLM_ROUTING_ENABLED: 'true',
      LLM_DATA_CLASSIFICATION: 'internal', LLM_MODELS: JSON.stringify([base, second])
    }
    const metrics = new TestMetrics()
    const service = new GenerationService(loadModelRegistry(runtimeEnv), runtimeEnv, metrics)
    const result = await request(service, metrics)
    assert.equal(result.status, 200)
    assert.equal((result.body.routing as { provider: string }).provider, 'openai')
    assert.equal((result.body.routing as { fallbackReason: string }).fallbackReason, 'rate_limit')
    assert.equal(groqCalls, 1)
    assert.equal(openaiCalls, 1)
  } finally {
    if (previous === undefined) delete process.env.OPENAI_BASE_URL
    else process.env.OPENAI_BASE_URL = previous
    server.close()
    await once(server, 'close')
  }
})

test('real LangChain adapters switch from mocked OpenAI outage to mocked Anthropic over HTTP', async () => {
  const upstream = express()
  upstream.use(express.json())
  let openaiCalls = 0
  let anthropicCalls = 0
  upstream.post('/v1/chat/completions', (_req, res) => {
    openaiCalls++
    res.status(503).json({ error: { type: 'server_error', message: 'unavailable' } })
  })
  upstream.post('/v1/messages', (_req, res) => {
    anthropicCalls++
    res.json({
      id: 'fake-anthropic', type: 'message', role: 'assistant', model: 'actual-anthropic',
      content: [{ type: 'text', text: '{"cases":[]}' }], stop_reason: 'end_turn', stop_sequence: null,
      usage: { input_tokens: 10, output_tokens: 5 }
    })
  })
  const server = upstream.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const root = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const previousOpenai = process.env.OPENAI_BASE_URL
  const previousAnthropic = process.env.ANTHROPIC_BASE_URL
  process.env.OPENAI_BASE_URL = `${root}/v1`
  process.env.ANTHROPIC_BASE_URL = root
  try {
    const runtimeEnv = {
      ...env, LLM_ROUTING_ENABLED: 'true', LLM_DATA_CLASSIFICATION: 'internal',
      LLM_MODELS: JSON.stringify([second, third])
    }
    const metrics = new TestMetrics()
    const service = new GenerationService(loadModelRegistry(runtimeEnv), runtimeEnv, metrics)
    const result = await request(service, metrics)
    assert.equal(result.status, 200)
    assert.equal((result.body.routing as { provider: string }).provider, 'anthropic')
    assert.equal((result.body.routing as { fallbackReason: string }).fallbackReason, 'unavailable')
    assert.equal(openaiCalls, 1)
    assert.equal(anthropicCalls, 1)
  } finally {
    if (previousOpenai === undefined) delete process.env.OPENAI_BASE_URL
    else process.env.OPENAI_BASE_URL = previousOpenai
    if (previousAnthropic === undefined) delete process.env.ANTHROPIC_BASE_URL
    else process.env.ANTHROPIC_BASE_URL = previousAnthropic
    server.close()
    await once(server, 'close')
  }
})

test('complexity selects configured tiers; preflight context skip is not fallback', async () => {
  const calls: string[] = []
  const simple = { ...base, tiers: ['simple'] as ModelConfig['tiers'], contextWindowTokens: 1100 }
  const complex = { ...second, tiers: ['simple', 'complex'] as ModelConfig['tiers'] }
  const { service, metrics } = setup([simple, complex], async model => { calls.push(model.id); return success })
  const result = await request(service, metrics, { ...story, acceptanceCriteria: '1\n2\n3\n4\n5\n6' })
  assert.equal(result.status, 200)
  assert.deepEqual(calls, ['openai'])
  assert.equal((result.body.routing as { complexity: string }).complexity, 'complex')
  assert.equal((result.body.routing as { fallbackUsed: boolean }).fallbackUsed, false)

  calls.length = 0
  const contextOnly = setup([{ ...base, contextWindowTokens: 1100 }, second], async model => {
    calls.push(model.id)
    return success
  })
  const skipped = await request(contextOnly.service, contextOnly.metrics)
  assert.equal(skipped.status, 200)
  assert.deepEqual(calls, ['openai'])
  assert.equal((skipped.body.routing as { fallbackUsed: boolean }).fallbackUsed, false)
})

test('unavailable, timeout, auth and invalid output switch only to eligible candidates', async () => {
  for (const [failure, expectedReason] of [
    [new ProviderError('unavailable', 503), 'unavailable'],
    [new ProviderError('timeout'), 'timeout'],
    [new ProviderError('provider_configuration', 401), 'provider_configuration'],
    [new ProviderError('provider_configuration', 403), 'provider_configuration'],
    [new ProviderError('invalid_output'), 'invalid_output']
  ] as const) {
    const calls: string[] = []
    const { service, metrics } = setup([base, second], async model => {
      calls.push(model.id)
      if (model.id === 'groq') throw failure
      return success
    })
    const result = await request(service, metrics)
    assert.equal(result.status, 200)
    assert.deepEqual(calls, ['groq', 'openai'])
    assert.equal((result.body.routing as { fallbackReason: string }).fallbackReason, expectedReason)
  }
})

test('context rejection switches only to a larger model, or returns 413', async () => {
  const calls: string[] = []
  const { service, metrics } = setup([base, second], async model => {
    calls.push(model.id)
    if (model.id === 'groq') throw new ProviderError('context_limit', 400)
    return success
  })
  const result = await request(service, metrics)
  assert.equal(result.status, 200)
  assert.deepEqual(calls, ['groq', 'openai'])
  assert.equal((result.body.routing as { fallbackReason: string }).fallbackReason, 'context_limit')
  const only = setup([base], async () => { throw new ProviderError('context_limit', 400) })
  assert.equal((await request(only.service, only.metrics)).status, 413)
})

test('malformed or invalid case output fails before fallback and never returns partial cases', async () => {
  for (const content of ['invalid json', '{"cases":"bad"}']) {
    let calls = 0
    const { service, metrics } = setup([base, second], async () => {
      calls++
      return calls === 1 ? { ...success, content } : success
    })
    const result = await request(service, metrics)
    assert.equal(result.status, 200)
    assert.equal(calls, 2)
    assert.equal((result.body.routing as { fallbackReason: string }).fallbackReason, 'invalid_output')
  }
  let calls = 0
  const invalid = setup([base, second, third], async () => { calls++; return { ...success, content: '{}' } })
  const result = await request(invalid.service, invalid.metrics)
  assert.equal(result.status, 502)
  assert.equal(result.body.code, 'INVALID_MODEL_OUTPUT')
  assert.equal(calls, 2)
  assert.equal('cases' in result.body, false)
})

test('refusal and invalid request stop immediately without fallback', async () => {
  for (const [kind, status] of [['refusal', 422], ['invalid_request', 400]] as const) {
    let calls = 0
    const { service, metrics } = setup([base, second], async () => { calls++; throw new ProviderError(kind) })
    const result = await request(service, metrics)
    assert.equal(result.status, status)
    assert.equal(calls, 1)
  }
})

test('attempt budget is three; same-model rate-limit retry requires Retry-After', async () => {
  const calls: string[] = []
  const limited = setup([base, second, third], async model => { calls.push(model.id); throw new ProviderError('rate_limit', 429) })
  const result = await request(limited.service, limited.metrics)
  assert.equal(result.status, 429)
  assert.deepEqual(calls, ['groq', 'openai', 'anthropic'])

  let retries = 0
  const same = setup([base], async () => {
    retries++
    if (retries === 1) throw new ProviderError('rate_limit', 429, 0)
    return success
  })
  const retried = await request(same.service, same.metrics)
  assert.equal(retried.status, 200)
  assert.equal(retries, 2)
  assert.equal((retried.body.routing as { fallbackUsed: boolean }).fallbackUsed, false)
  assert.equal((retried.body.routing as { attemptCount: number }).attemptCount, 2)

  let noDelayCalls = 0
  const noDelay = setup([base], async () => { noDelayCalls++; throw new ProviderError('rate_limit', 429) })
  assert.equal((await request(noDelay.service, noDelay.metrics)).status, 429)
  assert.equal(noDelayCalls, 1)

  let longDelayCalls = 0
  const longDelay = setup([base], async () => { longDelayCalls++; throw new ProviderError('rate_limit', 429, 60) }, 1000)
  const delayed = await request(longDelay.service, longDelay.metrics)
  assert.equal(delayed.status, 429)
  assert.equal(delayed.body.retryAfterSeconds, 60)
  assert.equal(longDelayCalls, 1)
})

test('mixed failures exhaust the budget and return a safe 503 with no cases', async () => {
  const calls: string[] = []
  const { service, metrics } = setup([base, second, third], async model => {
    calls.push(model.id)
    if (model.id === 'groq') throw new ProviderError('rate_limit', 429)
    if (model.id === 'openai') throw new ProviderError('unavailable', 503)
    throw new ProviderError('provider_configuration', 401)
  })
  const result = await request(service, metrics)
  assert.equal(result.status, 503)
  assert.equal(result.body.code, 'PROVIDERS_UNAVAILABLE')
  assert.equal(typeof result.body.requestId, 'string')
  assert.equal('cases' in result.body, false)
  assert.deepEqual(calls, ['groq', 'openai', 'anthropic'])
})

test('per-attempt timeout aborts provider and moves to fallback; overall timeout stops calls', async () => {
  events.length = 0
  const calls: string[] = []
  let aborted = false
  const { service, metrics } = setup([base, second], async (model, _system, _user, signal) => {
    calls.push(model.id)
    if (model.id !== 'groq') return success
    return new Promise<ModelResponse>((_resolve, reject) => {
      signal.addEventListener('abort', () => { aborted = true; reject(new Error('aborted')) }, { once: true })
    })
  }, 1000, 20)
  const result = await request(service, metrics)
  assert.equal(result.status, 200)
  assert.equal(aborted, true)
  assert.deepEqual(calls, ['groq', 'openai'])
  assert.equal((result.body.routing as { fallbackReason: string }).fallbackReason, 'timeout')

  let total = 0
  const timeout = setup([base, second], async () => { total++; return new Promise<ModelResponse>(() => {}) }, 20, 200)
  const expired = await request(timeout.service, timeout.metrics)
  assert.equal(expired.status, 504)
  assert.equal(total, 1)
  assert.ok(events.some(event => event.event === 'attempt' && event.outcome === 'deadline'))
})

test('caller cancellation prevents any later provider call', async () => {
  events.length = 0
  let calls = 0
  const controller = new AbortController()
  const { service } = setup([base, second], async (_model, _system, _user, signal) => {
    calls++
    return new Promise<ModelResponse>((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(new Error('cancelled')), { once: true })
      controller.abort()
    })
  })
  await assert.rejects(service.generate(story, 'request', Date.now(), controller.signal), RequestCancelled)
  assert.equal(calls, 1)
  assert.ok(events.some(event => event.event === 'attempt' && event.outcome === 'cancelled'))
})

test('policy denial and context overflow fail without calling a provider', async () => {
  let calls = 0
  const { service, registry, metrics } = setup([base], async () => { calls++; return success })
  registry.models[0].approvedDataClassifications = ['confidential']
  let result = await request(service, metrics)
  assert.equal(result.status, 403)
  registry.models[0].approvedDataClassifications = ['internal']
  registry.models[0].contextWindowTokens = 1100
  result = await request(service, metrics)
  assert.equal(result.status, 413)
  assert.equal(calls, 0)
})

test('input errors and missing usage retain safe response contracts', async () => {
  const { service, metrics } = setup([base], async () => ({ ...success, promptTokens: 0, completionTokens: 0, usageAvailable: false }))
  const invalid = await request(service, metrics, { ...story, storyTitle: ' ' })
  assert.equal(invalid.status, 400)
  assert.equal(invalid.body.code, 'INVALID_REQUEST')
  assert.equal(typeof invalid.body.requestId, 'string')
  const result = await request(service, metrics)
  assert.equal(result.status, 200)
  assert.equal((result.body.routing as { usageAvailable: boolean }).usageAvailable, false)
  assert.equal(result.body.promptTokens, 0)
})

test('real structured logs and aggregate metrics do not contain story or provider error content', async () => {
  const registry = loadModelRegistry({
    ...env, LLM_ROUTING_ENABLED: 'true', LLM_DATA_CLASSIFICATION: 'internal', LLM_MODELS: JSON.stringify([base, second])
  })
  const metrics = new GenerationMetrics()
  const service = new GenerationService(registry, env, metrics, async model => {
    if (model.id === 'groq') throw { status: 503, message: 'provider-private-marker' }
    return success
  })
  const logs: string[] = []
  const original = console.log
  console.log = (...args: unknown[]) => { logs.push(args.map(String).join(' ')) }
  try {
    const result = await request(service, metrics, { ...story, summary: 'story-private-marker' })
    assert.equal(result.status, 200)
    const output = logs.join('\n')
    assert.equal(output.includes('story-private-marker'), false)
    assert.equal(output.includes('provider-private-marker'), false)
    assert.equal(output.includes('test-key'), false)
    const snapshot = metrics.snapshot()
    assert.equal(snapshot.counts.get('attempt:groq:unavailable'), 1)
    assert.equal(snapshot.counts.get('attempt:openai:success'), 1)
    assert.equal(snapshot.totals.get('attempt:openai:success:promptTokens'), 12)
  } finally {
    console.log = original
  }
})
