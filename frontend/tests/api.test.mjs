import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'

let server
let generateTests
let GenerationApiError
let JiraApiError
let createJiraSession
let revokeJiraSession
let listJiraProjects
let listJiraStories
let getJiraStory

before(async () => {
  server = await createServer({
    root: fileURLToPath(new URL('..', import.meta.url)),
    configFile: false,
    envDir: false,
    server: { middlewareMode: true, hmr: false },
    appType: 'custom'
  })
  ;({
    generateTests,
    GenerationApiError,
    JiraApiError,
    createJiraSession,
    revokeJiraSession,
    listJiraProjects,
    listJiraStories,
    getJiraStory
  } = await server.ssrLoadModule('/src/api.ts'))
})

after(async () => {
  if (server) await server.close()
})

const request = {
  storyTitle: 'Synthetic sign-in',
  summary: 'A user signs in',
  acceptanceCriteria: 'Valid credentials grant access'
}
const legacyResponse = {
  cases: [{ id: '1', title: 'Sign in', steps: ['Sign in'], expectedResult: 'Access granted', category: 'positive' }],
  model: 'legacy-model',
  promptTokens: 10,
  completionTokens: 20
}

test('generation sends the existing request and consumes a legacy response', async (t) => {
  const fetchMock = t.mock.method(globalThis, 'fetch', async (_url, options) => {
    assert.equal(options.method, 'POST')
    assert.equal(options.headers['Content-Type'], 'application/json')
    assert.deepEqual(JSON.parse(options.body), request)
    return Response.json(legacyResponse)
  })
  assert.deepEqual(await generateTests(request), legacyResponse)
  assert.equal(fetchMock.mock.callCount(), 1)
  assert.match(fetchMock.mock.calls[0].arguments[0], /\/generate-tests$/)
})

test('generation preserves additive routing metadata and unknown extensions', async (t) => {
  const response = {
    ...legacyResponse,
    routing: {
      requestId: 'request-1', provider: 'openai', model: 'actual-model',
      complexity: 'simple', fallbackUsed: true, fallbackReason: 'rate_limit',
      attemptCount: 2, usageAvailable: true, futureDetail: 'ignored by existing consumers'
    }
  }
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => Response.json(response))
  assert.deepEqual(await generateTests(request), response)
  assert.equal(fetchMock.mock.callCount(), 1)
})

test('structured errors retain safe diagnostics without retrying or exposing the server message', async (t) => {
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => Response.json({
    error: 'sensitive provider details', code: 'RATE_LIMITED', requestId: 'request-123', retryAfterSeconds: 30
  }, { status: 429 }))
  await assert.rejects(generateTests(request), error => {
    assert.ok(error instanceof GenerationApiError)
    assert.equal(error.status, 429)
    assert.equal(error.code, 'RATE_LIMITED')
    assert.equal(error.requestId, 'request-123')
    assert.equal(error.retryAfterSeconds, 30)
    assert.equal(error.message.includes('sensitive'), false)
    return true
  })
  assert.equal(fetchMock.mock.callCount(), 1)
})

test('unknown and legacy errors use a generic message and reject unsafe diagnostics', async (t) => {
  for (const payload of [
    { error: 'private legacy error' },
    { error: 'private new error', code: 'FUTURE_CODE', requestId: 'unsafe request id', retryAfterSeconds: 3601 }
  ]) {
    const fetchMock = t.mock.method(globalThis, 'fetch', async () => Response.json(payload, { status: 503 }))
    await assert.rejects(generateTests(request), error => {
      assert.equal(error.status, 503)
      assert.equal(error.code, undefined)
      assert.equal(error.requestId, undefined)
      assert.equal(error.retryAfterSeconds, undefined)
      assert.equal(error.message, 'Generation failed. Please try again later.')
      return true
    })
    assert.equal(fetchMock.mock.callCount(), 1)
    fetchMock.mock.restore()
  }
})

test('non-JSON and network failures return safe errors without retrying', async (t) => {
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => new Response('private response body', { status: 502 }))
  await assert.rejects(generateTests(request), error => {
    assert.equal(error.status, 502)
    assert.equal(error.message, 'Generation failed. Please try again later.')
    return true
  })
  assert.equal(fetchMock.mock.callCount(), 1)
  fetchMock.mock.restore()

  const networkMock = t.mock.method(globalThis, 'fetch', async () => { throw new Error('private network details') })
  await assert.rejects(generateTests(request), error => {
    assert.equal(error.status, undefined)
    assert.equal(error.message, 'Generation failed. Please try again later.')
    return true
  })
  assert.equal(networkMock.mock.callCount(), 1)
})

test('generation forwards cancellation to fetch', async (t) => {
  const controller = new AbortController()
  const fetchMock = t.mock.method(globalThis, 'fetch', async (_url, options) => {
    assert.equal(options.signal, controller.signal)
    controller.abort()
    throw new DOMException('Aborted', 'AbortError')
  })
  await assert.rejects(generateTests(request, controller.signal), { name: 'AbortError' })
  assert.equal(fetchMock.mock.callCount(), 1)
})

const selection = {
  type: 'selected', requestId: 'stream-1', provider: 'groq', model: 'groq-model',
  complexity: 'simple', attempt: 1
}
function eventFrame(event, data) {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`
}

test('stream parses split UTF-8 and CRLF frames and emits progress before a result', async (t) => {
  const text = `: keep-alive\r\n\r\n${eventFrame('progress', selection)}${eventFrame('progress', {
    ...selection, type: 'switching', provider: 'openai', model: 'openai-model', attempt: 2,
    previousProvider: 'groq', previousModel: 'groq-model', reason: 'rate_limit'
  })}${eventFrame('result', { ...legacyResponse, model: 'model-é' })}`.replace(/(?<!\r)\n/g, '\r\n')
  const bytes = new TextEncoder().encode(text)
  const progress = []
  const fetchMock = t.mock.method(globalThis, 'fetch', async (_url, options) => {
    assert.equal(options.headers.Accept, 'text/event-stream')
    return new Response(new ReadableStream({
      start(controller) {
        for (let i = 0; i < bytes.length; i += 7) controller.enqueue(bytes.slice(i, i + 7))
        controller.close()
      }
    }), { headers: { 'Content-Type': 'text/event-stream; charset=utf-8' } })
  })
  const result = await generateTests(request, undefined, event => progress.push(event))
  assert.equal(result.model, 'model-é')
  assert.deepEqual(progress.map(event => event.type), ['selected', 'switching'])
  assert.equal(progress[1].reason, 'rate_limit')
  assert.equal(fetchMock.mock.callCount(), 1)
})

test('stream terminal error retains safe diagnostics despite HTTP 200', async (t) => {
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => new Response(
    eventFrame('progress', selection) + eventFrame('error', {
      status: 429, code: 'RATE_LIMITED', requestId: 'stream-1', retryAfterSeconds: 20, error: 'private upstream detail'
    }), { headers: { 'Content-Type': 'text/event-stream' } }
  ))
  await assert.rejects(generateTests(request, undefined, () => {}), error => {
    assert.equal(error.status, 429)
    assert.equal(error.code, 'RATE_LIMITED')
    assert.equal(error.requestId, 'stream-1')
    assert.equal(error.retryAfterSeconds, 20)
    assert.equal(error.message.includes('private'), false)
    return true
  })
  assert.equal(fetchMock.mock.callCount(), 1)
})

test('malformed, incomplete and mismatched streams fail safely without resubmitting', async (t) => {
  for (const text of [
    eventFrame('progress', selection),
    'event: progress\ndata: invalid JSON\n\n',
    eventFrame('progress', { ...selection, provider: 'unknown-provider' }),
    eventFrame('progress', selection) + eventFrame('progress', { ...selection, attempt: 2, requestId: 'different' }),
    eventFrame('result', { cases: 'invalid' })
  ]) {
    const fetchMock = t.mock.method(globalThis, 'fetch', async () => new Response(text, {
      headers: { 'Content-Type': 'text/event-stream' }
    }))
    await assert.rejects(generateTests(request, undefined, () => {}), error => {
      assert.ok(error instanceof GenerationApiError)
      assert.equal(error.message, 'Generation failed. Please try again later.')
      return true
    })
    assert.equal(fetchMock.mock.callCount(), 1)
    fetchMock.mock.restore()
  }
})

test('requesting progress still consumes legacy JSON without inventing events', async (t) => {
  const progress = []
  t.mock.method(globalThis, 'fetch', async () => Response.json(legacyResponse))
  assert.deepEqual(await generateTests(request, undefined, event => progress.push(event)), legacyResponse)
  assert.deepEqual(progress, [])
})

test('aborting after streamed progress cancels consumption and returns no result', async (t) => {
  const controller = new AbortController()
  t.mock.method(globalThis, 'fetch', async () => new Response(
    eventFrame('progress', selection) + eventFrame('result', legacyResponse),
    { headers: { 'Content-Type': 'text/event-stream' } }
  ))
  await assert.rejects(generateTests(request, controller.signal, () => controller.abort()), { name: 'AbortError' })
})

const jiraSessionId = 'A'.repeat(43)

test('JF1 creates and revokes an interactive Jira session', async (t) => {
  const fetchMock = t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (options.method === 'POST') {
      assert.match(url, /\/jira\/sessions$/)
      assert.deepEqual(JSON.parse(options.body), { email: 'test@example.com', apiToken: 'synthetic-token' })
      return Response.json({ sessionId: jiraSessionId, expiresAt: '2030-01-01T00:00:00.000Z' }, { status: 201 })
    }
    assert.equal(options.method, 'DELETE')
    assert.match(url, /\/jira\/sessions\/current$/)
    assert.equal(options.headers.Authorization, `Bearer ${jiraSessionId}`)
    return new Response(null, { status: 204 })
  })
  assert.deepEqual(await createJiraSession(' test@example.com ', ' synthetic-token '),
    { sessionId: jiraSessionId, expiresAt: '2030-01-01T00:00:00.000Z' })
  await revokeJiraSession(jiraSessionId)
  assert.equal(fetchMock.mock.callCount(), 2)
})

test('JF1 lists Jira projects and paginated stories', async (t) => {
  const fetchMock = t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url.includes('/jira/projects?')) {
      assert.equal(options.headers.Authorization, `Bearer ${jiraSessionId}`)
      assert.match(url, /startAt=50/)
      assert.match(url, /maxResults=25/)
      return Response.json({
        projects: [{ id: '10001', key: 'APP', name: 'App Project' }],
        pagination: { startAt: 50, maxResults: 25, isLast: true }
      })
    }
    assert.equal(options.method, 'POST')
    assert.equal(JSON.parse(options.body).nextPageToken, 'opaque-next')
    return Response.json({
      stories: [{ id: '20001', key: 'APP-1', summary: 'A story', status: 'To Do',
        issueType: 'Story', url: 'https://test.atlassian.net/browse/APP-1' }],
      isLast: false,
      nextPageToken: 'opaque-next-2'
    })
  })
  const projects = await listJiraProjects(jiraSessionId, 50, 25)
  assert.equal(projects.projects[0].key, 'APP')
  const stories = await listJiraStories(jiraSessionId, '10001', 'opaque-next')
  assert.equal(stories.stories[0].key, 'APP-1')
  assert.equal(stories.nextPageToken, 'opaque-next-2')
  assert.equal(fetchMock.mock.callCount(), 2)
})

test('JF1 retrieves selected Jira story detail and missing fields', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.match(url, /\/jira\/projects\/10001\/stories\/APP-1$/)
    assert.equal(options.headers.Authorization, `Bearer ${jiraSessionId}`)
    return Response.json({
      story: {
        id: '20001', key: 'APP-1', storyTitle: 'A story', summary: 'A story',
        acceptanceCriteria: '', description: 'Description', additionalInfo: 'Browser',
        status: 'To Do', issueType: 'Story', url: 'https://test.atlassian.net/browse/APP-1'
      },
      missingFields: ['Acceptance Criteria']
    })
  })
  const detail = await getJiraStory(jiraSessionId, '10001', 'APP-1')
  assert.equal(detail.story.description, 'Description')
  assert.deepEqual(detail.missingFields, ['Acceptance Criteria'])
})

test('JF1 Jira API errors are mapped safely and never expose private upstream text', async (t) => {
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => Response.json({
    error: 'private Jira response', code: 'JIRA_RATE_LIMITED', requestId: 'jira-request-1',
    retryAfterSeconds: 30
  }, { status: 429 }))
  await assert.rejects(listJiraProjects(jiraSessionId), error => {
    assert.ok(error instanceof JiraApiError)
    assert.equal(error.status, 429)
    assert.equal(error.code, 'JIRA_RATE_LIMITED')
    assert.equal(error.requestId, 'jira-request-1')
    assert.equal(error.retryAfterSeconds, 30)
    assert.equal(error.message.includes('private'), false)
    return true
  })
  assert.equal(fetchMock.mock.callCount(), 1)
})

test('JF1 rejects unsafe Jira client inputs and malformed payloads without a second call', async (t) => {
  await assert.rejects(listJiraProjects('unsafe', 0, 50), error => {
    assert.ok(error instanceof JiraApiError)
    assert.equal(error.code, 'JIRA_SESSION_INVALID')
    return true
  })
  await assert.rejects(listJiraStories(jiraSessionId, 'project-id'), error => {
    assert.ok(error instanceof JiraApiError)
    assert.equal(error.code, 'JIRA_INVALID_REQUEST')
    return true
  })

  const fetchMock = t.mock.method(globalThis, 'fetch', async () => Response.json({
    projects: 'invalid',
    pagination: {}
  }))
  await assert.rejects(listJiraProjects(jiraSessionId), error => {
    assert.ok(error instanceof JiraApiError)
    assert.equal(error.message, 'Jira returned an invalid project response.')
    return true
  })
  assert.equal(fetchMock.mock.callCount(), 1)
})
