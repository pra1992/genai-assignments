import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { JSDOM } from 'jsdom'
import { createServer } from 'vite'

let dom, server, App, act, createElement, createRoot

before(async () => {
  dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' })
  globalThis.window = dom.window
  globalThis.document = dom.window.document
  Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true })
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  ;({ act, createElement } = await import('react'))
  ;({ createRoot } = await import('react-dom/client'))
  server = await createServer({
    root: fileURLToPath(new URL('..', import.meta.url)),
    configFile: false,
    envDir: false,
    server: { middlewareMode: true, hmr: false },
    appType: 'custom'
  })
  ;({ default: App } = await server.ssrLoadModule('/src/App.tsx'))
})

after(async () => {
  if (server) await server.close()
  if (dom) dom.window.close()
})

async function render(t) {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  let mounted = true
  await act(async () => root.render(createElement(App)))
  t.after(async () => {
    if (mounted) await act(async () => root.unmount())
    container.remove()
  })
  return {
    container,
    unmount: async () => {
      await act(async () => root.unmount())
      mounted = false
    }
  }
}

async function fill(container) {
  for (const [id, value] of Object.entries({
    storyTitle: 'Synthetic title', summary: 'Synthetic summary', acceptanceCriteria: 'Synthetic criterion'
  })) {
    const field = container.querySelector(`#${id}`)
    const prototype = field.tagName === 'INPUT' ? window.HTMLInputElement.prototype : window.HTMLTextAreaElement.prototype
    await act(async () => {
      Object.getOwnPropertyDescriptor(prototype, 'value').set.call(field, value)
      field.dispatchEvent(new window.Event('input', { bubbles: true }))
    })
  }
}

async function submit(container) {
  await act(async () => container.querySelector('form').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true })))
}

function success(title, extra = {}) {
  return Response.json({
    cases: [{ id: '1', title, steps: ['Step'], expectedResult: 'Expected', category: 'positive' }],
    model: 'test-model', promptTokens: 1, completionTokens: 1, ...extra
  })
}

function routing(extra = {}) {
  return {
    requestId: 'request-1', provider: 'openai', model: 'actual-model', complexity: 'simple',
    fallbackUsed: false, attemptCount: 1, usageAvailable: true, ...extra
  }
}

test('duplicate submissions are blocked and reset prevents an old response overwriting a newer one', async (t) => {
  const calls = []
  t.mock.method(globalThis, 'fetch', (_url, options) => new Promise(resolve => calls.push({ resolve, signal: options.signal })))
  const { container } = await render(t)
  await fill(container)
  await submit(container)
  await submit(container)
  assert.equal(calls.length, 1)
  assert.equal(container.querySelector('.submit-btn').disabled, true)
  assert.equal(container.querySelector('.reset-btn').disabled, false)

  await act(async () => container.querySelector('.reset-btn').click())
  assert.equal(calls[0].signal.aborted, true)
  assert.equal(container.querySelector('#storyTitle').value, '')
  await fill(container)
  await submit(container)
  assert.equal(calls.length, 2)
  await act(async () => calls[0].resolve(success('Old generation')))
  assert.equal(container.querySelector('.results-container'), null)
  assert.equal(container.querySelector('.submit-btn').disabled, true)
  await act(async () => calls[1].resolve(success('New generation')))
  assert.match(container.querySelector('.results-container').textContent, /New generation/)
})

test('a late failure after reset does not replace the new loading state with an error', async (t) => {
  const calls = []
  t.mock.method(globalThis, 'fetch', (_url, options) => new Promise((resolve, reject) => {
    calls.push({ resolve, reject, signal: options.signal })
  }))
  const { container } = await render(t)
  await fill(container)
  await submit(container)
  await act(async () => container.querySelector('.reset-btn').click())
  await fill(container)
  await submit(container)
  await act(async () => calls[0].reject(new Error('old network failure')))
  assert.equal(container.querySelector('.error-banner'), null)
  assert.equal(container.querySelector('.submit-btn').disabled, true)
  await act(async () => calls[1].resolve(success('Current generation')))
  assert.match(container.querySelector('.results-container').textContent, /Current generation/)
})

test('unmount aborts a pending generation', async (t) => {
  let call
  t.mock.method(globalThis, 'fetch', (_url, options) => new Promise(resolve => { call = { resolve, signal: options.signal } }))
  const { container, unmount } = await render(t)
  await fill(container)
  await submit(container)
  await unmount()
  assert.equal(call.signal.aborted, true)
  await act(async () => call.resolve(success('Late result')))
})

test('a new request clears old results and a failure retains the story without retrying', async (t) => {
  let rejectNext
  let count = 0
  const fetchMock = t.mock.method(globalThis, 'fetch', () => {
    if (++count === 1) return Promise.resolve(success('Previous generation'))
    return new Promise((_resolve, reject) => { rejectNext = reject })
  })
  const { container } = await render(t)
  await fill(container)
  await submit(container)
  assert.match(container.querySelector('.results-container').textContent, /Previous generation/)
  await submit(container)
  assert.equal(container.querySelector('.results-container'), null)
  await act(async () => rejectNext(new Error('private network details')))
  assert.match(container.querySelector('.error-banner').textContent, /Generation failed\. Please try again later\./)
  assert.doesNotMatch(container.querySelector('.error-banner').textContent, /private network details/)
  assert.equal(container.querySelector('#storyTitle').value, 'Synthetic title')
  assert.equal(fetchMock.mock.callCount(), 2)
})

function progressFrame(data) {
  return `event: progress\ndata: ${JSON.stringify(data)}\n\n`
}

test('live selection and switching are visible before the generation finishes', async (t) => {
  let stream
  const selection = {
    type: 'selected', requestId: 'live-1', provider: 'groq', model: 'groq-model',
    complexity: 'simple', attempt: 1
  }
  const encoder = new TextEncoder()
  const fetchMock = t.mock.method(globalThis, 'fetch', async (_url, options) => {
    assert.equal(options.headers.Accept, 'text/event-stream')
    return new Response(new ReadableStream({ start(controller) { stream = controller } }), {
      headers: { 'Content-Type': 'text/event-stream' }
    })
  })
  const { container } = await render(t)
  await fill(container)
  await submit(container)
  await act(async () => stream.enqueue(encoder.encode(progressFrame(selection))))
  assert.match(container.querySelector('.loading[role="status"]').textContent, /Groq \(groq-model\) selected for a simple task/)
  assert.equal(container.querySelector('.results-container'), null)
  await act(async () => stream.enqueue(encoder.encode(progressFrame({
    ...selection, type: 'switching', provider: 'openai', model: 'openai-model', attempt: 2,
    previousProvider: 'groq', previousModel: 'groq-model', reason: 'rate_limit'
  }))))
  assert.match(container.querySelector('.loading[role="status"]').textContent, /Groq rate-limited; switching to OpenAI/)
  assert.equal(container.querySelector('[role="log"]').querySelectorAll('li').length, 2)
  assert.equal(container.querySelector('.submit-btn').disabled, true)
  await act(async () => {
    stream.enqueue(encoder.encode(`event: result\ndata: ${JSON.stringify({
      cases: [{ id: '1', title: 'Live result', steps: ['Step'], expectedResult: 'Expected', category: 'positive' }],
      model: 'openai-model', promptTokens: 1, completionTokens: 1,
      routing: routing({ provider: 'openai', model: 'openai-model', fallbackUsed: true, fallbackReason: 'rate_limit', attemptCount: 2 })
    })}\n\n`))
    stream.close()
  })
  assert.match(container.querySelector('.results-container').textContent, /Live result/)
  assert.equal(container.querySelector('.loading'), null)
  assert.equal(fetchMock.mock.callCount(), 1)
})

test('reset clears live progress and an old stream cannot update a newer generation', async (t) => {
  const streams = []
  const encoder = new TextEncoder()
  t.mock.method(globalThis, 'fetch', async () => new Response(new ReadableStream({
    start(controller) { streams.push(controller) }
  }), { headers: { 'Content-Type': 'text/event-stream' } }))
  const { container } = await render(t)
  await fill(container)
  await submit(container)
  const selection = {
    type: 'selected', requestId: 'old-stream', provider: 'groq', model: 'old-model', complexity: 'simple', attempt: 1
  }
  await act(async () => streams[0].enqueue(encoder.encode(progressFrame(selection))))
  await act(async () => container.querySelector('.reset-btn').click())
  assert.equal(container.querySelector('[role="log"]'), null)
  await fill(container)
  await submit(container)
  await act(async () => {
    streams[0].enqueue(encoder.encode(progressFrame({
      ...selection, type: 'retrying', reason: 'timeout', attempt: 2
    })))
    streams[0].close()
    streams[1].enqueue(encoder.encode(progressFrame({
      ...selection, requestId: 'new-stream', provider: 'openai', model: 'new-model'
    })))
  })
  assert.match(container.querySelector('.loading').textContent, /OpenAI \(new-model\) selected/)
  assert.doesNotMatch(container.querySelector('[role="log"]').textContent, /old-model/)
  await act(async () => {
    streams[1].enqueue(encoder.encode('event: error\ndata: {"status":503,"code":"PROVIDERS_UNAVAILABLE","requestId":"new-stream"}\n\n'))
    streams[1].close()
  })
  assert.match(container.querySelector('[role="alert"]').textContent, /temporarily unavailable/)
  assert.equal(container.querySelector('.results-container'), null)
})

test('direct success and same-model retry show the actual provider without a fallback notice', async (t) => {
  let attempts = 0
  t.mock.method(globalThis, 'fetch', async () => success('Routed case', {
    routing: routing({ attemptCount: ++attempts })
  }))
  const { container } = await render(t)
  await fill(container)
  for (let i = 0; i < 2; i++) {
    await submit(container)
    const status = container.querySelector('.routing-status')
    assert.equal(status.getAttribute('role'), 'status')
    assert.match(status.textContent, /Generated with OpenAI/)
    assert.doesNotMatch(status.textContent, /alternative/)
    const metadata = container.querySelector('.results-meta').textContent
    assert.match(metadata, /Provider: OpenAI/)
    assert.match(metadata, /Model: actual-model/)
    assert.doesNotMatch(metadata, /test-model/)
    assert.match(metadata, /Reported tokens: 2/)
  }
})

test('fallback notices describe known reasons without displaying unknown provider content', async (t) => {
  const examples = [
    ['rate_limit', /service was busy/],
    ['unavailable', /service was unavailable/],
    ['timeout', /service timed out/],
    ['context_limit', /request exceeded a model size limit/],
    ['invalid_output', /response could not be validated/],
    ['provider_configuration', /provider configuration was unavailable/],
    ['private-unrecognized-reason', /alternative model or provider/]
  ]
  let index = 0
  t.mock.method(globalThis, 'fetch', async () => success('Fallback case', {
    routing: routing({ provider: 'anthropic', fallbackUsed: true, fallbackReason: examples[index++][0], attemptCount: 2 })
  }))
  const { container } = await render(t)
  await fill(container)
  for (const [, expected] of examples) {
    await submit(container)
    const status = container.querySelector('.routing-status').textContent
    assert.match(status, /alternative model or provider/)
    assert.match(status, expected)
    assert.doesNotMatch(status, /private-unrecognized-reason/)
    assert.match(container.querySelector('.results-meta').textContent, /Provider: Anthropic/)
  }
})

test('missing usage and unexpected metadata do not invent provider or token values', async (t) => {
  const responses = [
    { routing: routing({ usageAvailable: false }), promptTokens: 0, completionTokens: 0 },
    { routing: { ...routing(), provider: '__proto__', model: { private: 'do not render' }, fallbackUsed: true, fallbackReason: 'unknown' } },
    { routing: 'unexpected metadata', promptTokens: 0, completionTokens: 0 },
    {}
  ]
  let index = 0
  t.mock.method(globalThis, 'fetch', async () => success('Case', responses[index++]))
  const { container } = await render(t)
  await fill(container)
  await submit(container)
  let metadata = container.querySelector('.results-meta').textContent
  assert.match(metadata, /Usage unavailable/)
  assert.doesNotMatch(metadata, /tokens: 0/i)
  await submit(container)
  metadata = container.querySelector('.results-meta').textContent
  assert.match(metadata, /Provider: unavailable/)
  assert.doesNotMatch(metadata, /__proto__|do not render/)
  await submit(container)
  metadata = container.querySelector('.results-meta').textContent
  assert.match(metadata, /Provider: unavailable/)
  assert.match(metadata, /Usage unavailable/)
  await submit(container)
  metadata = container.querySelector('.results-meta').textContent
  assert.match(metadata, /Model: test-model/)
  assert.match(metadata, /Legacy reported tokens: 2/)
  assert.doesNotMatch(metadata, /Provider:/)
})

test('structured error is announced with safe request ID and retry guidance', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    error: 'private upstream error', code: 'RATE_LIMITED', requestId: 'request-123', retryAfterSeconds: 30
  }, { status: 429 }))
  const { container } = await render(t)
  await fill(container)
  await submit(container)
  const alert = container.querySelector('[role="alert"]')
  assert.match(alert.textContent, /service is busy/i)
  assert.match(alert.textContent, /Try again after 30 seconds/)
  assert.match(alert.textContent, /Request ID: request-123/)
  assert.doesNotMatch(alert.textContent, /private upstream error/)
  assert.equal(container.querySelector('#storyTitle').value, 'Synthetic title')
})

test('context, exhausted providers and deadline errors show no cases and do not retry', async (t) => {
  const scenarios = [
    { status: 413, code: 'CONTEXT_LIMIT', message: /story is too long/i },
    { status: 429, code: 'RATE_LIMITED', message: /service is busy/i },
    { status: 503, code: 'PROVIDERS_UNAVAILABLE', message: /temporarily unavailable/i },
    { status: 504, code: 'GENERATION_TIMEOUT', message: /timed out/i },
    { status: 422, code: 'CONTENT_REFUSED', message: /content policy/i }
  ]
  let index = 0
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => {
    const scenario = scenarios[index++]
    return Response.json({ error: 'private upstream detail', code: scenario.code, requestId: 'request-1' }, { status: scenario.status })
  })
  const { container } = await render(t)
  await fill(container)
  for (const [i, scenario] of scenarios.entries()) {
    await submit(container)
    const alert = container.querySelector('[role="alert"]')
    assert.match(alert.textContent, scenario.message)
    assert.match(alert.textContent, /Request ID: request-1/)
    assert.doesNotMatch(alert.textContent, /private upstream detail/)
    assert.equal(container.querySelector('.results-container'), null)
    assert.equal(fetchMock.mock.callCount(), i + 1)
  }
})

test('required validation and expandable cases are accessible and JF2 Jira session is reversible', async (t) => {
  const calls = []
  const fetchMock = t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push({ url, options })
    if (url.endsWith('/jira/sessions')) return Response.json({
      sessionId: 'A'.repeat(43), expiresAt: '2030-01-01T00:00:00.000Z'
    }, { status: 201 })
    if (url.endsWith('/jira/sessions/current')) return new Response(null, { status: 204 })
    if (url.includes('/jira/projects?')) return Response.json({
      projects: [], pagination: { startAt: 0, maxResults: 50, isLast: true }
    })
    return success('Accessible case')
  })
  const { container } = await render(t)
  await submit(container)
  assert.match(container.querySelector('[role="alert"]').textContent, /are required/)
  assert.equal(container.querySelector('#storyTitle').getAttribute('aria-invalid'), 'true')
  assert.equal(fetchMock.mock.callCount(), 0)

  await act(async () => container.querySelector('.jira-btn').click())
  assert.ok(container.querySelector('.jira-dialog'))
  const email = container.querySelector('#jiraEmail')
  const token = container.querySelector('#jiraApiToken')
  for (const [field, value] of [[email, 'test@example.com'], [token, 'synthetic-token']]) {
    await act(async () => {
      Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(field, value)
      field.dispatchEvent(new window.Event('input', { bubbles: true }))
    })
  }
  await act(async () => container.querySelector('.jira-dialog').dispatchEvent(
    new window.Event('submit', { bubbles: true, cancelable: true })
  ))
  assert.equal(container.querySelector('.jira-dialog'), null)
  assert.match(container.querySelector('.jira-panel').textContent, /JIRA project/)
  assert.match(container.querySelector('.jira-btn').textContent, /Disconnect/)
  assert.equal(container.querySelector('#jiraApiToken'), null)
  assert.equal(calls[0].options.method, 'POST')
  assert.equal(JSON.parse(calls[0].options.body).apiToken, 'synthetic-token')

  await fill(container)
  await submit(container)
  const toggle = container.querySelector('button.test-case-id')
  assert.equal(toggle.getAttribute('aria-expanded'), 'false')
  await act(async () => toggle.click())
  assert.equal(toggle.getAttribute('aria-expanded'), 'true')
  assert.ok(container.querySelector(`#${toggle.getAttribute('aria-controls')}`))
  assert.match(container.querySelector('.expanded-details').textContent, /Test Steps/)

  await act(async () => container.querySelector('.reset-btn').click())
  assert.equal(container.querySelector('.jira-panel'), null)
  assert.equal(container.querySelector('.results-container'), null)
  assert.equal(container.querySelector('#storyTitle').value, '')
  assert.equal(calls.some(call => call.url.endsWith('/jira/sessions/current') && call.options.method === 'DELETE'), true)
})

test('JF3 project/story selection imports all five Jira fields and replaces old form values', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url.endsWith('/jira/sessions')) return Response.json({
      sessionId: 'A'.repeat(43), expiresAt: '2030-01-01T00:00:00.000Z'
    }, { status: 201 })
    if (url.includes('/jira/projects?')) return Response.json({
      projects: [{ id: '10001', key: 'APP', name: 'App Project' }],
      pagination: { startAt: 0, maxResults: 50, isLast: true }
    })
    if (url.endsWith('/jira/projects/10001/stories') && options.method === 'POST') return Response.json({
      stories: [{ id: '20001', key: 'APP-1', summary: 'Imported story', status: 'To Do',
        issueType: 'Story', url: 'https://test.atlassian.net/browse/APP-1' }],
      isLast: true
    })
    if (url.endsWith('/jira/projects/10001/stories/APP-1')) return Response.json({
      story: {
        id: '20001', key: 'APP-1', storyTitle: 'Imported title', summary: 'Imported summary',
        acceptanceCriteria: 'Imported acceptance criteria', description: 'Imported description',
        additionalInfo: '', status: 'To Do', issueType: 'Story',
        url: 'https://test.atlassian.net/browse/APP-1'
      },
      missingFields: ['Additional Info']
    })
    return success('Generated from Jira')
  })

  const { container } = await render(t)
  await fill(container)
  await act(async () => container.querySelector('.jira-btn').click())
  for (const [id, value] of [['jiraEmail', 'test@example.com'], ['jiraApiToken', 'synthetic-token']]) {
    const field = container.querySelector(`#${id}`)
    await act(async () => {
      Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(field, value)
      field.dispatchEvent(new window.Event('input', { bubbles: true }))
    })
  }
  await act(async () => container.querySelector('.jira-dialog').dispatchEvent(
    new window.Event('submit', { bubbles: true, cancelable: true })
  ))

  const project = container.querySelector('#jiraProject')
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set.call(project, '10001')
    project.dispatchEvent(new window.Event('change', { bubbles: true }))
  })
  const story = container.querySelector('#jiraStory')
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set.call(story, 'APP-1')
    story.dispatchEvent(new window.Event('change', { bubbles: true }))
  })

  assert.equal(container.querySelector('#storyTitle').value, 'Imported title')
  assert.equal(container.querySelector('#summary').value, 'Imported summary')
  assert.equal(container.querySelector('#acceptanceCriteria').value, 'Imported acceptance criteria')
  assert.equal(container.querySelector('#description').value, 'Imported description')
  assert.equal(container.querySelector('#additionalInfo').value, '')
  assert.match(container.querySelector('.jira-missing-fields').textContent, /Additional Info/)
})
