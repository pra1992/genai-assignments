import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { createServer, AddressInfo } from 'node:net'
import test from 'node:test'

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

test('LangChain provider packages load under CommonJS', () => {
  const script = [
    "const assert = require('node:assert/strict')",
    "assert.equal(typeof require('@langchain/groq').ChatGroq, 'function')",
    "assert.equal(typeof require('@langchain/openai').ChatOpenAI, 'function')",
    "assert.equal(typeof require('@langchain/anthropic').ChatAnthropic, 'function')"
  ].join(';')
  const result = spawnSync(process.execPath, ['-e', script], { encoding: 'utf8' })
  assert.equal(result.status, 0, `Provider packages did not load: ${result.stderr}`)
})

for (const mode of ['legacy', 'langchain'] as const) {
test(`compiled backend starts in ${mode} mode and serves its health endpoint`, async () => {
  const port = await availablePort()
  const policy = [{
    id: 'test-groq', provider: 'groq', modelId: 'test-model', enabled: true, approved: true,
    approvedDataClassifications: ['internal'], tiers: ['simple', 'complex'],
    contextWindowTokens: 20000, maxOutputTokens: 1000, costRank: 1, priority: 1
  }]
  const child = spawn(process.execPath, ['dist/server.js'], {
    env: {
      ...process.env, PORT: String(port), NODE_ENV: 'test',
      groq_API_KEY: 'test-key', groq_API_BASE: 'https://api.groq.com/openai/v1',
      LLM_ROUTING_ENABLED: mode === 'langchain' ? 'true' : 'false',
      LLM_DATA_CLASSIFICATION: 'internal', LLM_MODELS: JSON.stringify(policy),
      LLM_MAX_INPUT_BYTES: '1024', LLM_MAX_BODY_BYTES: '2048'
    },
    stdio: ['ignore', 'pipe', 'pipe']
  })
  const exited = new Promise<number | null>(resolve => child.once('exit', resolve))
  child.stderr.resume()

  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Backend startup timed out')), 15000)
      child.once('error', error => {
        clearTimeout(timer)
        reject(error)
      })
      child.once('exit', code => {
        clearTimeout(timer)
        reject(new Error(`Backend exited before startup: ${code}`))
      })
      let output = ''
      child.stdout.on('data', chunk => {
        output += chunk.toString()
        if (output.includes('Backend server running')) {
          clearTimeout(timer)
          resolve()
        }
      })
    })

    const response = await fetch(`http://127.0.0.1:${port}/api/health`, {
      signal: AbortSignal.timeout(5000)
    })
    assert.equal(response.status, 200)
    assert.equal((await response.json() as { status: string }).status, 'OK')
    if (mode === 'langchain') {
      const url = `http://127.0.0.1:${port}/api/generate-tests`
      const malformed = await fetch(url, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{',
        signal: AbortSignal.timeout(5000)
      })
      assert.equal(malformed.status, 400)
      const error = await malformed.json() as { code: string, requestId: string }
      assert.equal(error.code, 'INVALID_REQUEST')
      assert.ok(error.requestId)
      const oversized = await fetch(url, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ summary: 'x'.repeat(3000) }), signal: AbortSignal.timeout(5000)
      })
      assert.equal(oversized.status, 413)
      const limitError = await oversized.json() as { code: string, requestId: string }
      assert.equal(limitError.code, 'CONTEXT_LIMIT')
      assert.ok(limitError.requestId)
    }
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill()
    await exited
  }
})
}
