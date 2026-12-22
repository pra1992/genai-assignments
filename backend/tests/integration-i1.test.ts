import assert from 'node:assert/strict'
import { ChildProcess, fork } from 'node:child_process'
import { once } from 'node:events'
import { cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { AddressInfo, createServer } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import express from 'express'

async function availablePort(): Promise<number> {
  const server = createServer()
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const port = (server.address() as AddressInfo).port
  await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
  return port
}

interface Backend {
  child: ChildProcess
  port: number
  exited: Promise<unknown[]>
  output: () => string
}

async function stop(backend: Backend): Promise<void> {
  if (backend.child.connected) backend.child.send('shutdown')
  await backend.exited
}

async function prepareBackend(temp: string): Promise<void> {
  await mkdir(path.join(temp, 'backend'))
  await cp(path.resolve('dist'), path.join(temp, 'backend', 'dist'), { recursive: true })
  await writeFile(path.join(temp, 'run.cjs'), [
    "process.on('message', message => { if (message === 'shutdown') process.exit(0) })",
    "process.on('disconnect', () => process.exit(0))",
    'setTimeout(() => process.exit(2), 30000)',
    "require('./backend/dist/server.js')"
  ].join('\n'))
}

async function startBackend(temp: string, upstreamPort: number, routed: boolean, existingPort?: number): Promise<Backend> {
  const port = existingPort ?? await availablePort()
  const policy = [{
    id: 'test-groq', provider: 'groq', modelId: 'test-model', enabled: true, approved: true,
    approvedDataClassifications: ['internal'], tiers: ['simple', 'complex'],
    contextWindowTokens: 20000, maxOutputTokens: 1000, costRank: 1, priority: 1
  }]
  const child = fork(path.join(temp, 'run.cjs'), [], {
    execArgv: [],
    env: {
      PATH: process.env.PATH,
      SystemRoot: process.env.SystemRoot,
      NODE_PATH: path.resolve('..', 'node_modules'),
      NODE_ENV: 'test',
      PORT: String(port), CORS_ORIGIN: 'http://127.0.0.1',
      groq_API_KEY: 'synthetic-key', groq_MODEL: 'test-model',
      groq_API_BASE: `http://127.0.0.1:${upstreamPort}/openai/v1`,
      LLM_ROUTING_ENABLED: String(routed), LLM_MODELS: JSON.stringify(policy),
      LLM_DATA_CLASSIFICATION: 'internal', LLM_MAX_INPUT_BYTES: '50000', LLM_MAX_BODY_BYTES: '100000',
      JIRA_BASE_URL: 'http://127.0.0.1', JIRA_EMAIL: 'synthetic', JIRA_PROJECT_KEY: 'SYNTHETIC'
    },
    silent: true
  })
  const backend: Backend = { child, port, exited: once(child, 'exit'), output: () => output }
  let output = ''
  child.stderr?.on('data', chunk => { output += chunk.toString() })
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`Backend startup timed out: ${output}`)), 15000)
      child.once('error', error => {
        clearTimeout(timer)
        reject(error)
      })
      child.once('exit', () => {
        clearTimeout(timer)
        reject(new Error(`Backend exited before startup: ${output}`))
      })
      child.stdout?.on('data', chunk => {
        output += chunk.toString()
        if (output.includes('Backend server running')) {
          clearTimeout(timer)
          resolve()
        }
      })
    })
    return backend
  } catch (error) {
    await stop(backend)
    throw error
  }
}

test('compiled backend preserves the legacy contract when routing is enabled and after rollback', async () => {
  const temp = await mkdtemp(path.join(tmpdir(), 'story-tests-i1-'))
  const upstream = express()
  upstream.use(express.json())
  let upstreamCalls = 0
  upstream.post('/openai/v1/chat/completions', (_req, res) => {
    upstreamCalls++
    res.json({
      id: 'synthetic', object: 'chat.completion', created: 1, model: 'actual-model',
      choices: [{
        index: 0, finish_reason: 'stop',
        message: { role: 'assistant', content: JSON.stringify({
          cases: [{ id: 'T1', title: 'Synthetic case', steps: ['Act'], expectedResult: 'Success', category: 'positive' }]
        }) }
      }],
      usage: { prompt_tokens: 12, completion_tokens: 8, total_tokens: 20 }
    })
  })
  const server = upstream.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const backends: Backend[] = []
  try {
    await prepareBackend(temp)
    const request = { storyTitle: 'Synthetic story title', summary: 'Synthetic summary', acceptanceCriteria: 'Synthetic criterion' }
    const outputs = []
    let port: number | undefined
    for (const routed of [true, false]) {
      const backend = await startBackend(temp, (server.address() as AddressInfo).port, routed, port)
      port = backend.port
      backends.push(backend)
      const base = `http://127.0.0.1:${backend.port}`
      const health = await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(5000) })
      assert.equal(health.status, 200)
      assert.equal((await health.json() as { status: string }).status, 'OK')
      const response = await fetch(`${base}/api/generate-tests`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(request), signal: AbortSignal.timeout(10000)
      })
      assert.equal(response.status, 200)
      outputs.push(await response.json() as {
        cases: unknown[], model: string, promptTokens: number, completionTokens: number,
        routing?: { provider: string, model: string, fallbackUsed: boolean }
      })
      if (routed) {
        const invalid = await fetch(`${base}/api/generate-tests`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...request, storyTitle: '   ' }), signal: AbortSignal.timeout(5000)
        })
        assert.equal(invalid.status, 400)
        assert.equal((await invalid.json() as { code: string }).code, 'INVALID_REQUEST')
      }
      await stop(backend)
    }
    assert.deepEqual(outputs[0].cases, outputs[1].cases)
    assert.equal(outputs[0].model, outputs[1].model)
    assert.equal(outputs[0].promptTokens, outputs[1].promptTokens)
    assert.equal(outputs[0].completionTokens, outputs[1].completionTokens)
    assert.deepEqual(
      { provider: outputs[0].routing?.provider, model: outputs[0].routing?.model, fallbackUsed: outputs[0].routing?.fallbackUsed },
      { provider: 'groq', model: 'actual-model', fallbackUsed: false }
    )
    assert.equal(outputs[1].routing, undefined)
    assert.equal(upstreamCalls, 2)
    for (const backend of backends) {
      assert.equal(backend.output().includes('synthetic-key'), false)
      assert.equal(backend.output().includes(request.storyTitle), false)
    }
  } finally {
    await Promise.all(backends.map(stop))
    server.close()
    await once(server, 'close')
    await rm(temp, { recursive: true, force: true })
  }
})

test('rollback does not replay a routed request that was in flight', async () => {
  const temp = await mkdtemp(path.join(tmpdir(), 'story-tests-i3-'))
  const upstream = express()
  upstream.use(express.json())
  let upstreamCalls = 0
  let notifyFirstCall: () => void = () => {}
  const firstCall = new Promise<void>(resolve => { notifyFirstCall = resolve })
  upstream.post('/openai/v1/chat/completions', (_req, res) => {
    upstreamCalls++
    if (upstreamCalls === 1) {
      notifyFirstCall()
      return
    }
    res.json({
      id: 'synthetic', object: 'chat.completion', created: 1, model: 'actual-model',
      choices: [{
        index: 0, finish_reason: 'stop',
        message: { role: 'assistant', content: '{"cases":[]}' }
      }],
      usage: { prompt_tokens: 12, completion_tokens: 8, total_tokens: 20 }
    })
  })
  const server = upstream.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const backends: Backend[] = []
  try {
    await prepareBackend(temp)
    const routed = await startBackend(temp, (server.address() as AddressInfo).port, true)
    backends.push(routed)
    const url = `http://127.0.0.1:${routed.port}/api/generate-tests`
    const request = { storyTitle: 'Synthetic title', summary: 'Synthetic summary', acceptanceCriteria: 'Synthetic criterion' }
    const options = {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(request), signal: AbortSignal.timeout(10000)
    }
    const pending = fetch(url, options).then(() => 'response', () => 'disconnected')
    await Promise.race([
      firstCall,
      new Promise<never>((_resolve, reject) => setTimeout(() => reject(new Error('Mock provider was not called')), 5000))
    ])
    await stop(routed)
    assert.equal(await pending, 'disconnected')
    const legacy = await startBackend(temp, (server.address() as AddressInfo).port, false, routed.port)
    backends.push(legacy)
    assert.equal(upstreamCalls, 1)
    const retry = await fetch(url, { ...options, signal: AbortSignal.timeout(10000) })
    assert.equal(retry.status, 200)
    assert.equal(upstreamCalls, 2)
  } finally {
    await Promise.all(backends.map(stop))
    server.close()
    await once(server, 'close')
    await rm(temp, { recursive: true, force: true })
  }
})
