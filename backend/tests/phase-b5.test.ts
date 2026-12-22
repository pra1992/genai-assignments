import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import test from 'node:test'

const groq = {
  id: 'fake-groq', provider: 'groq', modelId: 'fake-model', enabled: true, approved: true,
  approvedDataClassifications: ['internal'], tiers: ['simple', 'complex'],
  contextWindowTokens: 20000, maxOutputTokens: 1000, costRank: 1, priority: 1
}

function run(args: string[], models: unknown[] = [groq]) {
  return spawnSync(process.execPath, ['--import', 'tsx', 'scripts/smokeProviders.ts', ...args], {
    encoding: 'utf8',
    env: {
      ...process.env, LLM_ROUTING_ENABLED: 'true', LLM_DATA_CLASSIFICATION: 'internal',
      LLM_MODELS: JSON.stringify(models), LLM_MAX_COST_RANK: '3',
      LLM_MAX_INPUT_BYTES: '50000', LLM_MAX_BODY_BYTES: '10485760',
      groq_API_KEY: 'synthetic-secret-marker', OPENAI_API_KEY: 'synthetic-openai-key'
    }
  })
}

test('provider smoke preflight uses no network and does not print credentials', () => {
  const result = run([])
  assert.equal(result.status, 0)
  assert.match(result.stdout, /groq: eligible \(no provider call made\)/)
  assert.match(result.stdout, /openai: disabled/)
  assert.equal(`${result.stdout}${result.stderr}`.includes('synthetic-secret-marker'), false)
})

test('live smoke requires explicit cost confirmation', () => {
  const result = run(['--run'])
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /require both --run and --confirm-cost/)
})

test('enabled but unapproved provider is reported blocked', () => {
  const openai = { ...groq, id: 'fake-openai', provider: 'openai', modelId: 'fake-openai-model', approved: false }
  const result = run([], [groq, openai])
  assert.notEqual(result.status, 0)
  assert.match(result.stdout, /openai: blocked/)
  assert.equal(`${result.stdout}${result.stderr}`.includes('synthetic-openai-key'), false)
})
