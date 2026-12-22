import assert from 'node:assert/strict'
import { once } from 'node:events'
import { request as httpRequest } from 'node:http'
import { AddressInfo } from 'node:net'
import test from 'node:test'
import express from 'express'
import { Response } from 'node-fetch'
import { InteractiveJiraClient, JiraAuthenticator } from '../src/jira/interactiveJiraClient'
import { JiraError } from '../src/jira/jiraErrors'
import { JiraSessionStore } from '../src/jira/jiraSessionStore'
import { JiraCredentials, configuredJiraSite } from '../src/jira/jiraSchemas'
import { createJiraRouter } from '../src/routes/jira'

const credentials = { email: 'test@example.com', apiToken: 'synthetic-jira-secret' }
const account = { accountId: 'synthetic-account', active: true }

async function withServer(
  authenticator: JiraAuthenticator,
  run: (base: string, sessions: JiraSessionStore, logs: string[]) => Promise<void>,
  sessions = new JiraSessionStore()
): Promise<void> {
  const logs: string[] = []
  const app = express()
  app.use('/api/jira', createJiraRouter(undefined, {
    sessions, createAuthenticator: () => authenticator, log: event => { logs.push(JSON.stringify(event)) }
  }))
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    await run(`http://127.0.0.1:${(server.address() as AddressInfo).port}`, sessions, logs)
  } finally {
    sessions.dispose()
    server.close()
    await once(server, 'close')
  }
}

function login(base: string, body: unknown = credentials): Promise<globalThis.Response> {
  return fetch(`${base}/api/jira/sessions`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
  })
}

function revoke(base: string, id?: string): Promise<globalThis.Response> {
  return fetch(`${base}/api/jira/sessions/current`, {
    method: 'DELETE', headers: id === undefined ? {} : { Authorization: `Bearer ${id}` }
  })
}

function errorCode(code: string, status: number): (error: unknown) => boolean {
  return error => {
    assert.ok(error instanceof JiraError)
    assert.equal(error.code, code)
    assert.equal(error.status, status)
    return true
  }
}

test('interactive client authenticates only against configured HTTPS Jira without redirects', async () => {
  let calls = 0
  const client = new InteractiveJiraClient('https://test.atlassian.net/', async (url, init) => {
    calls++
    assert.equal(url, 'https://test.atlassian.net/rest/api/3/myself')
    assert.equal(init?.redirect, 'error')
    assert.equal(init?.size, 64 * 1024)
    assert.deepEqual(init?.headers, {
      Authorization: `Basic ${Buffer.from(`${credentials.email}:${credentials.apiToken}`).toString('base64')}`,
      Accept: 'application/json'
    })
    return new Response(JSON.stringify(account))
  })
  await client.authenticate(credentials, new AbortController().signal)
  assert.equal(calls, 1)
  for (const site of [undefined, 'http://test.atlassian.net', 'https://example.com',
    'https://test.atlassian.net.evil.com', 'https://user:secret@test.atlassian.net',
    'https://test.atlassian.net/path', 'https://test.atlassian.net?key=secret',
    'https://test.atlassian.net#secret', 'https://test.atlassian.net:8443']) {
    assert.throws(() => configuredJiraSite(site), errorCode('JIRA_CONFIGURATION_ERROR', 502))
  }
})

test('interactive HTTP failures are safe and never retried', async () => {
  for (const [status, code, returnedStatus] of [
    [401, 'JIRA_AUTH_FAILED', 401], [403, 'JIRA_FORBIDDEN', 403],
    [429, 'JIRA_RATE_LIMITED', 429], [500, 'JIRA_UNAVAILABLE', 503],
    [302, 'JIRA_UNAVAILABLE', 503]
  ] as const) {
    let calls = 0
    const client = new InteractiveJiraClient('https://test.atlassian.net', async () => {
      calls++
      return new Response(`private-upstream ${credentials.apiToken}`, { status, headers: { 'Retry-After': '9999' } })
    })
    await assert.rejects(client.authenticate(credentials, new AbortController().signal), error => {
      errorCode(code, returnedStatus)(error)
      assert.ok(error instanceof JiraError)
      assert.equal(error.message.includes(credentials.apiToken), false)
      assert.equal(error.message.includes('private-upstream'), false)
      if (status === 429) assert.equal(error.retryAfterSeconds, 300)
      return true
    })
    assert.equal(calls, 1)
  }
})

test('invalid account JSON, account shape and inactive account cannot create a login success', async () => {
  for (const body of ['not-json', '{}', '{"accountId":"x","active":"true"}']) {
    const client = new InteractiveJiraClient('https://test.atlassian.net', async () => new Response(body))
    await assert.rejects(client.authenticate(credentials, new AbortController().signal), errorCode('JIRA_INVALID_RESPONSE', 502))
  }
  const inactive = new InteractiveJiraClient('https://test.atlassian.net',
    async () => new Response(JSON.stringify({ ...account, active: false })))
  await assert.rejects(inactive.authenticate(credentials, new AbortController().signal), errorCode('JIRA_FORBIDDEN', 403))
  const oversized = new InteractiveJiraClient('https://test.atlassian.net',
    async () => new Response(JSON.stringify({ ...account, extra: 'x'.repeat(70_000) }), { size: 64 * 1024 }))
  await assert.rejects(oversized.authenticate(credentials, new AbortController().signal), errorCode('JIRA_INVALID_RESPONSE', 502))
})

test('upstream timeout, cancellation and network failures remain safe', async () => {
  const waitingRequest: ConstructorParameters<typeof InteractiveJiraClient>[1] = async (_url, init) => {
    return new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new Error('private-network-marker')), { once: true })
    })
  }
  const timeout = new InteractiveJiraClient('https://test.atlassian.net', waitingRequest, 10)
  await assert.rejects(timeout.authenticate(credentials, new AbortController().signal), errorCode('JIRA_TIMEOUT', 504))
  const cancellation = new AbortController()
  const pending = new InteractiveJiraClient('https://test.atlassian.net', waitingRequest).authenticate(credentials, cancellation.signal)
  cancellation.abort()
  await assert.rejects(pending, errorCode('JIRA_UNAVAILABLE', 503))
  const network = new InteractiveJiraClient('https://test.atlassian.net', async () => { throw new Error(credentials.apiToken) })
  await assert.rejects(network.authenticate(credentials, new AbortController().signal), errorCode('JIRA_UNAVAILABLE', 503))
})

test('session expiry, isolation, revocation and capacity discard credentials and cancel work', () => {
  let now = 0
  const store = new JiraSessionStore(() => now, 1000, 2)
  try {
    const first = store.create(credentials)
    const secondCredentials = { email: 'second@example.com', apiToken: 'second-synthetic-secret' }
    const second = store.create(secondCredentials)
    assert.notEqual(first.sessionId, second.sessionId)
    assert.equal(Buffer.from(first.sessionId, 'base64url').length, 32)
    assert.deepEqual(store.resolve(second.sessionId).credentials, secondCredentials)
    const firstResolved = store.resolve(first.sessionId)
    firstResolved.credentials.apiToken = 'changed-copy'
    assert.equal(store.resolve(first.sessionId).credentials.apiToken, credentials.apiToken)
    assert.throws(() => store.create(credentials), errorCode('JIRA_SESSION_CAPACITY', 503))
    store.revoke(first.sessionId)
    assert.equal(firstResolved.signal.aborted, true)
    assert.throws(() => store.resolve(first.sessionId), errorCode('JIRA_SESSION_INVALID', 401))
    const secondSignal = store.resolve(second.sessionId).signal
    now = 1000
    assert.throws(() => store.resolve(second.sessionId), errorCode('JIRA_SESSION_EXPIRED', 401))
    assert.equal(secondSignal.aborted, true)
    const fresh = store.create(credentials)
    const freshSignal = store.resolve(fresh.sessionId).signal
    store.dispose()
    assert.equal(freshSignal.aborted, true)
    assert.throws(() => store.resolve(fresh.sessionId), errorCode('JIRA_SESSION_INVALID', 401))
  } finally {
    store.dispose()
  }
})

test('session cleanup reclaims expired capacity without a lookup', () => {
  let now = 0
  const store = new JiraSessionStore(() => now, 1000, 1)
  try {
    const first = store.create(credentials)
    const signal = store.resolve(first.sessionId).signal
    now = 1001
    store.create(credentials)
    assert.equal(signal.aborted, true)
    assert.throws(() => store.resolve(first.sessionId), errorCode('JIRA_SESSION_INVALID', 401))
  } finally {
    store.dispose()
  }
})

test('HTTP session create/revoke returns only an opaque capability and safe logs', async () => {
  await withServer({ async authenticate(value) { assert.deepEqual(value, credentials) } }, async (base, sessions, logs) => {
    const response = await login(base)
    assert.equal(response.status, 201)
    assert.equal(response.headers.get('cache-control'), 'no-store')
    const body = await response.json() as { sessionId: string; expiresAt: string }
    assert.deepEqual(Object.keys(body).sort(), ['expiresAt', 'sessionId'])
    assert.equal(Number.isFinite(Date.parse(body.expiresAt)), true)
    assert.deepEqual(sessions.resolve(body.sessionId).credentials, credentials)
    const removed = await revoke(base, body.sessionId)
    assert.equal(removed.status, 204)
    assert.equal(await removed.text(), '')
    assert.equal((await revoke(base, body.sessionId)).status, 401)
    for (const secret of [credentials.apiToken, credentials.email, body.sessionId]) {
      assert.equal(logs.join('\n').includes(secret), false)
    }
    assert.equal(logs.some(log => log.includes('"operation":"authenticate"') && log.includes('"status":201')), true)
  })
})

test('invalid credentials, caller URLs and oversized/malformed JSON are rejected before upstream calls', async () => {
  let calls = 0
  await withServer({ async authenticate() { calls++ } }, async base => {
    for (const body of [{}, { ...credentials, email: 'not-email' }, { ...credentials, apiToken: '' },
      { ...credentials, apiToken: 'header\r\ninjection' }, { ...credentials, baseUrl: 'https://evil.com' }]) {
      const response = await login(base, body)
      assert.equal(response.status, 400)
      const error = await response.json() as { code: string; requestId: string }
      assert.equal(error.code, 'JIRA_INVALID_REQUEST')
      assert.equal(typeof error.requestId, 'string')
    }
    for (const body of ['{"apiToken":"synthetic-secret",', JSON.stringify({ ...credentials, apiToken: 'x'.repeat(9000) })]) {
      const response = await fetch(`${base}/api/jira/sessions`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body
      })
      assert.equal(response.status, 400)
      const error = await response.text()
      assert.equal(error.includes('synthetic-secret'), false)
      assert.equal(error.includes('JIRA_INVALID_REQUEST'), true)
    }
    assert.equal(calls, 0)
  })
})

test('safe HTTP failures include correlation and bounded Retry-After without credentials', async () => {
  await withServer({ async authenticate() {
    throw new JiraError('JIRA_RATE_LIMITED', 429, 'Jira is rate-limited. Retry manually later.', 30)
  } }, async (base, _sessions, logs) => {
    const response = await login(base)
    assert.equal(response.status, 429)
    assert.equal(response.headers.get('retry-after'), '30')
    const body = await response.json() as { code: string; requestId: string; retryAfterSeconds: number }
    assert.equal(body.code, 'JIRA_RATE_LIMITED')
    assert.equal(body.retryAfterSeconds, 30)
    assert.match(logs[0], new RegExp(body.requestId))
  })
  await withServer({ async authenticate() { throw new Error(`private-error ${credentials.apiToken}`) } }, async (base, _sessions, logs) => {
    const response = await login(base)
    assert.equal(response.status, 500)
    const body = await response.text()
    assert.match(body, /JIRA_INTERNAL_ERROR/)
    assert.equal(`${body}${logs.join('')}`.includes(credentials.apiToken), false)
    assert.equal(`${body}${logs.join('')}`.includes('private-error'), false)
  })
})

test('missing, invalid and expired session headers are explicit 401 errors', async () => {
  let now = 0
  const store = new JiraSessionStore(() => now, 1000)
  await withServer({ async authenticate() {} }, async base => {
    assert.equal((await revoke(base)).status, 401)
    assert.equal((await revoke(base, 'not-a-session')).status, 401)
    const created = await (await login(base)).json() as { sessionId: string }
    now = 1000
    const expired = await revoke(base, created.sessionId)
    assert.equal(expired.status, 401)
    assert.equal((await expired.json() as { code: string }).code, 'JIRA_SESSION_EXPIRED')
  }, store)
})

test('full session capacity rejects login before contacting Jira', async () => {
  const store = new JiraSessionStore(Date.now, 30_000, 1)
  store.create(credentials)
  let calls = 0
  await withServer({ async authenticate() { calls++ } }, async base => {
    const response = await login(base)
    assert.equal(response.status, 503)
    assert.equal((await response.json() as { code: string }).code, 'JIRA_SESSION_CAPACITY')
    assert.equal(calls, 0)
  }, store)
})

test('concurrent authentication is bounded without retrying or leaking credentials', async () => {
  let calls = 0
  let started!: () => void
  let release!: () => void
  const ready = new Promise<void>(resolve => { started = resolve })
  const held = new Promise<void>(resolve => { release = resolve })
  await withServer({ async authenticate() {
    calls++
    if (calls === 10) started()
    await held
  } }, async base => {
    const pending = Array.from({ length: 10 }, () => login(base))
    try {
      await ready
      const denied = await login(base)
      assert.equal(denied.status, 503)
      assert.equal((await denied.json() as { code: string }).code, 'JIRA_SESSION_CAPACITY')
      assert.equal(calls, 10)
    } finally {
      release()
      const responses = await Promise.all(pending)
      assert.equal(responses.every(response => response.status === 201), true)
      await Promise.all(responses.map(response => response.json()))
    }
  })
})

test('simultaneous login completion cannot overfill the session store', async () => {
  let calls = 0
  let started!: () => void
  let release!: () => void
  const ready = new Promise<void>(resolve => { started = resolve })
  const held = new Promise<void>(resolve => { release = resolve })
  await withServer({ async authenticate() {
    calls++
    if (calls === 2) started()
    await held
  } }, async base => {
    const pending = [login(base), login(base)]
    await ready
    release()
    const responses = await Promise.all(pending)
    assert.deepEqual(responses.map(response => response.status).sort(), [201, 503])
    await Promise.all(responses.map(response => response.json()))
  }, new JiraSessionStore(Date.now, 30_000, 1))
})

test('disconnected login aborts authentication and cannot create a lingering session', async () => {
  let started!: () => void
  let cancelled!: () => void
  const ready = new Promise<void>(resolve => { started = resolve })
  const aborted = new Promise<void>(resolve => { cancelled = resolve })
  await withServer({ async authenticate(_value: JiraCredentials, signal: AbortSignal) {
    started()
    await new Promise<void>(resolve => signal.addEventListener('abort', () => { cancelled(); resolve() }, { once: true }))
  } }, async (base, store, logs) => {
    let created = 0
    const create = store.create.bind(store)
    store.create = value => { created++; return create(value) }
    const request = httpRequest(`${base}/api/jira/sessions`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }
    })
    request.on('error', () => {})
    request.end(JSON.stringify(credentials))
    await ready
    request.destroy()
    await aborted
    await new Promise<void>(resolve => setImmediate(resolve))
    assert.equal(created, 0)
    assert.equal(logs.some(log => log.includes('JIRA_UNAVAILABLE')), true)
  })
})

test('interactive project discovery validates, paginates and redacts Jira project responses', async () => {
  const client = new InteractiveJiraClient('https://test.atlassian.net', async (url, init) => {
    assert.equal(url, 'https://test.atlassian.net/rest/api/3/project/search?startAt=0&maxResults=50&orderBy=key&expand=description%2Clead')
    assert.equal(init?.redirect, 'error')
    assert.equal(init?.size, 128 * 1024)
    assert.equal((init?.headers as Record<string, string>).Authorization,
      `Basic ${Buffer.from(`${credentials.email}:${credentials.apiToken}`).toString('base64')}`)
    return new Response(JSON.stringify({
      values: [{ id: '10001', key: 'APP', name: 'App Project' }],
      startAt: 0,
      maxResults: 50,
      total: 1,
      isLast: true
    }))
  })
  await assert.doesNotReject(client.listProjects(credentials, new AbortController().signal, 0, 50))
  const result = await client.listProjects(credentials, new AbortController().signal, 0, 50)
  assert.deepEqual(result, {
    projects: [{ id: '10001', key: 'APP', name: 'App Project' }],
    pagination: { startAt: 0, maxResults: 50, isLast: true }
  })

  const malformed = new InteractiveJiraClient('https://test.atlassian.net',
    async () => new Response(JSON.stringify({ values: {}, startAt: 0, maxResults: 50, total: 0, isLast: true })))
  await assert.rejects(malformed.listProjects(credentials, new AbortController().signal, 0, 50),
    errorCode('JIRA_INVALID_RESPONSE', 502))
})

test('interactive project route requires a session and validates bounded paging', async () => {
  await withServer({ async authenticate() {} }, async (base, sessions) => {
    const loginResponse = await login(base)
    const { sessionId } = await loginResponse.json() as { sessionId: string }
    const missing = await fetch(`${base}/api/jira/projects`)
    assert.equal(missing.status, 401)
    assert.equal((await missing.json() as { code: string }).code, 'JIRA_SESSION_INVALID')

    for (const query of ['startAt=-1', 'startAt=abc', 'maxResults=0', 'maxResults=51', 'startAt=100001']) {
      const response = await fetch(`${base}/api/jira/projects?${query}`, {
        headers: { Authorization: `Bearer ${sessionId}` }
      })
      assert.equal(response.status, 400)
      assert.equal((await response.json() as { code: string }).code, 'JIRA_INVALID_REQUEST')
    }
    sessions.revoke(sessionId)
  })
})

test('project route returns account projects and keeps session credentials out of logs', async () => {
  const logs: string[] = []
  const app = express()
  const sessions = new JiraSessionStore()
  app.use('/api/jira', createJiraRouter(undefined, {
    sessions,
    createAuthenticator: () => ({ async authenticate() {} }),
    createProjectLister: () => ({
      async listProjects(value, signal, startAt, maxResults) {
        assert.deepEqual(value, credentials)
        assert.equal(signal.aborted, false)
        assert.equal(startAt, 50)
        assert.equal(maxResults, 25)
        return {
          projects: [{ id: '10001', key: 'APP', name: 'App Project' }],
          pagination: { startAt: 50, maxResults: 25, isLast: true }
        }
      }
    }),
    log: event => { logs.push(JSON.stringify(event)) }
  }))
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    const loginResponse = await login(base)
    const { sessionId } = await loginResponse.json() as { sessionId: string }
    const response = await fetch(`${base}/api/jira/projects?startAt=50&maxResults=25`, {
      headers: { Authorization: `Bearer ${sessionId}` }
    })
    assert.equal(response.status, 200)
    const body = await response.json()
    assert.deepEqual(body, {
      projects: [{ id: '10001', key: 'APP', name: 'App Project' }],
      pagination: { startAt: 50, maxResults: 25, isLast: true }
    })
    assert.equal(response.headers.get('cache-control'), 'no-store')
    const joined = `${logs.join('\n')}${JSON.stringify(body)}`
    assert.equal(joined.includes(credentials.email), false)
    assert.equal(joined.includes(credentials.apiToken), false)
    assert.equal(joined.includes(sessionId), false)
  } finally {
    sessions.dispose()
    server.close()
    await once(server, 'close')
  }
})

test('interactive story client lists only project stories and maps selected issue details', async () => {
  const acField = 'customfield_10010'
  const additionalField = 'customfield_10011'
  const previousAc = process.env.JIRA_ACCEPTANCE_CRITERIA_FIELD_ID
  const previousAdditional = process.env.JIRA_ADDITIONAL_INFO_FIELD_ID
  process.env.JIRA_ACCEPTANCE_CRITERIA_FIELD_ID = acField
  process.env.JIRA_ADDITIONAL_INFO_FIELD_ID = additionalField
  try {
    const client = new InteractiveJiraClient('https://test.atlassian.net', async (url, init) => {
      if (url.endsWith('/rest/api/3/project/10001')) {
        return new Response(JSON.stringify({ id: '10001', key: 'APP', name: 'App' }))
      }
      if (url.endsWith('/rest/api/3/search/jql')) {
        assert.equal(init?.method, 'POST')
        const body = JSON.parse(String(init?.body)) as { jql: string; nextPageToken?: string }
        assert.match(body.jql, /project = 10001/)
        assert.match(body.jql, /issuetype in \("Story"\)/)
        assert.equal(body.nextPageToken, 'opaque-next-page')
        return new Response(JSON.stringify({
          issues: [{
            id: '20001',
            key: 'APP-1',
            fields: {
              project: { id: '10001', key: 'APP' },
              summary: 'A sample story',
              status: { name: 'To Do' },
              issuetype: { name: 'Story' }
            }
          }],
          nextPageToken: 'opaque-next-page-2',
          isLast: false
        }))
      }
      if (url.includes('/rest/api/3/issue/APP-1?fields=')) {
        return new Response(JSON.stringify({
          id: '20001',
          key: 'APP-1',
          fields: {
            project: { id: '10001', key: 'APP' },
            summary: 'A sample story',
            description: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Description text' }] }] },
            status: { name: 'Done' },
            issuetype: { name: 'Story' },
            [acField]: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Given a user\nWhen they act\nThen it works' }] }] },
            [additionalField]: 'Browser'
          }
        }))
      }
      throw new Error(`unexpected URL ${url}`)
    })

    const listed = await client.listStories(credentials, new AbortController().signal, '10001', 'opaque-next-page')
    assert.deepEqual(listed, {
      stories: [{ id: '20001', key: 'APP-1', summary: 'A sample story', status: 'To Do', issueType: 'Story',
        url: 'https://test.atlassian.net/browse/APP-1' }],
      isLast: false,
      nextPageToken: 'opaque-next-page-2'
    })
    const detail = await client.getStory(credentials, new AbortController().signal, '10001', 'APP-1')
    assert.equal(detail.story.storyTitle, 'A sample story')
    assert.equal(detail.story.summary, 'A sample story')
    assert.equal(detail.story.acceptanceCriteria, 'Given a user\nWhen they act\nThen it works')
    assert.equal(detail.story.description, 'Description text')
    assert.equal(detail.story.additionalInfo, 'Browser')
    assert.deepEqual(detail.missingFields, [])
  } finally {
    if (previousAc === undefined) delete process.env.JIRA_ACCEPTANCE_CRITERIA_FIELD_ID
    else process.env.JIRA_ACCEPTANCE_CRITERIA_FIELD_ID = previousAc
    if (previousAdditional === undefined) delete process.env.JIRA_ADDITIONAL_INFO_FIELD_ID
    else process.env.JIRA_ADDITIONAL_INFO_FIELD_ID = previousAdditional
  }
})

test('story routes enforce session, project and issue validation', async () => {
  await withServer({ async authenticate() {} }, async (base, sessions) => {
    const loginResponse = await login(base)
    const { sessionId } = await loginResponse.json() as { sessionId: string }
    const headers = { Authorization: `Bearer ${sessionId}`, 'Content-Type': 'application/json' }

    const missingSession = await fetch(`${base}/api/jira/projects/10001/stories`, { method: 'POST', headers: {}, body: '{}' })
    assert.equal(missingSession.status, 401)

    const badProject = await fetch(`${base}/api/jira/projects/not-a-project/stories`, { method: 'POST', headers, body: '{}' })
    assert.equal(badProject.status, 400)
    assert.equal((await badProject.json() as { code: string }).code, 'JIRA_INVALID_REQUEST')

    const badBody = await fetch(`${base}/api/jira/projects/10001/stories`, {
      method: 'POST', headers, body: JSON.stringify({ unknown: true })
    })
    assert.equal(badBody.status, 400)

    const malformedJson = await fetch(`${base}/api/jira/projects/10001/stories`, {
      method: 'POST', headers, body: '{"nextPageToken":'
    })
    assert.equal(malformedJson.status, 400)
    assert.equal((await malformedJson.json() as { code: string }).code, 'JIRA_INVALID_REQUEST')

    const badKey = await fetch(`${base}/api/jira/projects/10001/stories/not-a-key`, { headers })
    assert.equal(badKey.status, 400)

    sessions.revoke(sessionId)
  })
})

test('story route lists pages and selected detail while redacting credentials', async () => {
  const logs: string[] = []
  const app = express()
  app.use(express.json({ limit: '8kb' }))
  const sessions = new JiraSessionStore()
  app.use('/api/jira', createJiraRouter(undefined, {
    sessions,
    createAuthenticator: () => ({ async authenticate() {} }),
    createStoryClient: () => ({
      async listStories(value, signal, projectId, nextPageToken) {
        assert.deepEqual(value, credentials)
        assert.equal(signal.aborted, false)
        assert.equal(projectId, '10001')
        assert.equal(nextPageToken, 'opaque-next')
        return {
          stories: [{ id: '20001', key: 'APP-1', summary: 'A story', status: 'To Do', issueType: 'Story',
            url: 'https://test.atlassian.net/browse/APP-1' }],
          isLast: false,
          nextPageToken: 'opaque-next-2'
        }
      },
      async getStory(value, signal, projectId, issueKey) {
        assert.deepEqual(value, credentials)
        assert.equal(signal.aborted, false)
        assert.equal(projectId, '10001')
        assert.equal(issueKey, 'APP-1')
        return {
          story: { id: '20001', key: 'APP-1', storyTitle: 'A story', summary: 'A story',
            acceptanceCriteria: '', description: '', additionalInfo: '', status: 'To Do',
            issueType: 'Story', url: 'https://test.atlassian.net/browse/APP-1' },
          missingFields: ['Acceptance Criteria']
        }
      }
    }),
    log: event => { logs.push(JSON.stringify(event)) }
  }))
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    const loginResponse = await login(base)
    const { sessionId } = await loginResponse.json() as { sessionId: string }
    const headers = { Authorization: `Bearer ${sessionId}`, 'Content-Type': 'application/json' }
    const listResponse = await fetch(`${base}/api/jira/projects/10001/stories`, {
      method: 'POST', headers, body: JSON.stringify({ nextPageToken: 'opaque-next' })
    })
    assert.equal(listResponse.status, 200)
    const listBody = await listResponse.json() as { nextPageToken: string }
    assert.equal(listBody.nextPageToken, 'opaque-next-2')

    const detailResponse = await fetch(`${base}/api/jira/projects/10001/stories/APP-1`, { headers })
    assert.equal(detailResponse.status, 200)
    const detailBody = await detailResponse.json() as { missingFields: string[] }
    assert.deepEqual(detailBody.missingFields, ['Acceptance Criteria'])
    const joined = `${logs.join('\n')}${JSON.stringify(listBody)}${JSON.stringify(detailBody)}`
    for (const secret of [credentials.email, credentials.apiToken, sessionId]) assert.equal(joined.includes(secret), false)
  } finally {
    sessions.dispose()
    server.close()
    await once(server, 'close')
  }
})
