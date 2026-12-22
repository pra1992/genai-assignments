import assert from 'node:assert/strict'
import { once } from 'node:events'
import { AddressInfo } from 'node:net'
import test from 'node:test'
import express from 'express'
import { Response } from 'node-fetch'
import { GroqClient } from '../src/llm/groqClient'
import { createGenerateRouter } from '../src/routes/generate'
import { createJiraRouter } from '../src/routes/jira'

const story = {
  storyTitle: 'Sign in',
  summary: 'A user signs in',
  acceptanceCriteria: 'Valid credentials grant access'
}

const generated = {
  cases: [{
    id: 'TC-001',
    title: 'Sign in successfully',
    steps: ['Enter valid credentials'],
    expectedResult: 'Access is granted',
    category: 'Positive'
  }],
  promptTokens: 0,
  completionTokens: 0
}

async function withServer(app: express.Express, run: (baseUrl: string) => Promise<void>): Promise<void> {
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    await run(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)
  } finally {
    server.close()
    await once(server, 'close')
  }
}

function post(baseUrl: string, path: string, body?: unknown): Promise<globalThis.Response> {
  return fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body)
  })
}

test('generation preserves the existing request and response contract', async () => {
  let prompt = ''
  const app = express()
  app.use(express.json())
  app.use('/api/generate-tests', createGenerateRouter(() => ({
    async generateTests(_systemPrompt, userPrompt) {
      prompt = userPrompt
      return { content: JSON.stringify(generated), model: 'test-model', promptTokens: 25, completionTokens: 12 }
    }
  })))

  await withServer(app, async baseUrl => {
    const response = await post(baseUrl, '/api/generate-tests', story)
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), {
      ...generated, model: 'test-model', promptTokens: 25, completionTokens: 12
    })
    assert.match(prompt, /Valid credentials grant access/)
  })
})

test('generation accepts cases without model-supplied usage and returns provider usage', async () => {
  const app = express()
  app.use(express.json())
  app.use('/api/generate-tests', createGenerateRouter(() => ({
    async generateTests() {
      return { content: JSON.stringify({ cases: generated.cases }), model: 'test-model', promptTokens: 25, completionTokens: 12 }
    }
  })))

  await withServer(app, async baseUrl => {
    const response = await post(baseUrl, '/api/generate-tests', story)
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), {
      cases: generated.cases, model: 'test-model', promptTokens: 25, completionTokens: 12
    })
  })
})

test('invalid request is rejected before creating a provider client', async () => {
  let calls = 0
  const app = express()
  app.use(express.json())
  app.use('/api/generate-tests', createGenerateRouter(() => {
    calls++
    throw new Error('client must not be created')
  }))

  await withServer(app, async baseUrl => {
    const response = await post(baseUrl, '/api/generate-tests', { ...story, storyTitle: '' })
    assert.equal(response.status, 400)
    assert.match((await response.json() as { error: string }).error, /Validation error/)
    assert.equal(calls, 0)
  })
})

test('invalid model JSON and schema produce 502 responses', async () => {
  let content = 'not-json'
  const app = express()
  app.use(express.json())
  app.use('/api/generate-tests', createGenerateRouter(() => ({
    async generateTests() {
      return { content, promptTokens: 0, completionTokens: 0 }
    }
  })))

  await withServer(app, async baseUrl => {
    let response = await post(baseUrl, '/api/generate-tests', story)
    assert.equal(response.status, 502)
    assert.equal((await response.json() as { error: string }).error, 'LLM returned invalid JSON format')
    content = JSON.stringify({ cases: 'not-an-array' })
    response = await post(baseUrl, '/api/generate-tests', story)
    assert.equal(response.status, 502)
    assert.equal((await response.json() as { error: string }).error, 'LLM response does not match expected schema')
  })
})

test('legacy Jira preserves success and sanitizes unknown errors with a mock client', async () => {
  const issue = { id: '1', key: 'PROJ-1', summary: 'A story', status: 'Open', issueType: 'Story' }
  let fail = false
  const app = express()
  app.use('/api/jira', createJiraRouter(() => ({
    async connectAndFetchStories() {
      if (fail) throw new Error('Jira unavailable')
      return [issue]
    }
  })))
  const originalError = console.error
  console.error = () => {}
  try {
    await withServer(app, async baseUrl => {
      let response = await post(baseUrl, '/api/jira/connect')
      assert.equal(response.status, 200)
      assert.deepEqual(await response.json(), { connected: true, stories: [issue] })
      fail = true
      response = await post(baseUrl, '/api/jira/connect')
      assert.equal(response.status, 502)
      assert.deepEqual(await response.json(), { error: 'Failed to connect to JIRA' })
    })
  } finally {
    console.error = originalError
  }
})

test('Groq request and generation errors do not log keys, stories, responses or provider errors', async () => {
  const secret = 'test-secret-abcdef'
  const sensitiveStory = 'private-story-marker'
  const providerError = 'private-provider-error-marker'
  const previousKey = process.env.groq_API_KEY
  process.env.groq_API_KEY = secret
  const logs: string[] = []
  const originals = { log: console.log, warn: console.warn, error: console.error }
  const capture = (...args: unknown[]) => { logs.push(args.map(String).join(' ')) }
  console.log = capture
  console.warn = capture
  console.error = capture
  try {
    let fail = false
    const client = new GroqClient(async (_url, init) => {
      assert.equal((init?.headers as Record<string, string>).Authorization, `Bearer ${secret}`)
      if (fail) throw new Error(`${providerError} ${secret} ${sensitiveStory}`)
      return new Response(JSON.stringify({
        choices: [{ message: { content: JSON.stringify(generated) } }],
        model: 'test-model',
        usage: { prompt_tokens: 25, completion_tokens: 12 }
      }), { status: 200 })
    })
    const app = express()
    app.use(express.json())
    app.use('/api/generate-tests', createGenerateRouter(() => client))
    await withServer(app, async baseUrl => {
      let response = await post(baseUrl, '/api/generate-tests', { ...story, summary: sensitiveStory })
      assert.equal(response.status, 200)
      fail = true
      response = await post(baseUrl, '/api/generate-tests', { ...story, summary: sensitiveStory })
      assert.equal(response.status, 502)
      assert.deepEqual(await response.json(), { error: 'Failed to generate tests from LLM service' })
    })
    const output = logs.join('\n')
    for (const value of [secret, secret.slice(0, 10), secret.slice(-4), sensitiveStory, providerError, generated.cases[0].title]) {
      assert.equal(output.includes(value), false, `log leaked ${value}`)
    }
  } finally {
    console.log = originals.log
    console.warn = originals.warn
    console.error = originals.error
    if (previousKey === undefined) delete process.env.groq_API_KEY
    else process.env.groq_API_KEY = previousKey
  }
})

test('Groq HTTP errors contain status but not provider response bodies', async () => {
  const client = new GroqClient(async () => new Response('sensitive upstream body', { status: 429 }))
  await assert.rejects(client.generateTests('system', 'story'), error => {
    assert.ok(error instanceof Error)
    assert.equal(error.message, 'Groq API returned HTTP 429')
    assert.equal(error.message.includes('sensitive upstream body'), false)
    return true
  })
})
