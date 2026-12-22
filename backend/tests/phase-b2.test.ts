import assert from 'node:assert/strict'
import test from 'node:test'
import { ApiErrorSchema, GeneratedCasesSchema, GenerateRequestSchema, GenerateResponseSchema } from '../src/schemas'
import { loadModelRegistry, ModelConfig } from '../src/llm/modelRegistry'
import { classifyComplexity, estimateInputTokens, fitsContext, selectCandidates } from '../src/llm/modelRouter'

const model: ModelConfig = {
  id: 'groq-default',
  provider: 'groq',
  modelId: 'test-model',
  enabled: true,
  approved: true,
  approvedDataClassifications: ['internal'],
  tiers: ['simple', 'complex'],
  contextWindowTokens: 1000,
  maxInputTokens: 1000,
  maxOutputTokens: 100,
  costRank: 1,
  priority: 1
}

function environment(models: unknown[], extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  return {
    LLM_ROUTING_ENABLED: 'true',
    LLM_DATA_CLASSIFICATION: 'internal',
    LLM_MODELS: JSON.stringify(models),
    groq_API_KEY: 'test-groq-secret',
    OPENAI_API_KEY: 'test-openai-secret',
    ANTHROPIC_API_KEY: 'test-anthropic-secret',
    ...extra
  }
}

test('model registry is disabled by default and maps existing Groq settings without returning keys', () => {
  const registry = loadModelRegistry({
    groq_API_KEY: 'test-groq-secret',
    groq_MODEL: 'existing-model',
    groq_API_BASE: 'https://example.test/v1'
  })
  assert.equal(registry.routingEnabled, false)
  assert.equal(registry.groqModel, 'existing-model')
  assert.equal(registry.groqBaseUrl, 'https://example.test/v1')
  assert.equal(registry.credentialsAvailable.groq, true)
  assert.equal(JSON.stringify(registry).includes('test-groq-secret'), false)

  const { modelId: _modelId, ...withoutModelId } = model
  const active = loadModelRegistry(environment([withoutModelId], { groq_MODEL: 'existing-model' }))
  assert.equal(active.models[0].modelId, 'existing-model')
})

test('enabled providers require credentials; disabled providers do not', () => {
  const openai = { ...model, id: 'openai', provider: 'openai', modelId: 'openai-model' }
  assert.throws(() => loadModelRegistry(environment([openai], { OPENAI_API_KEY: '  ' })), /requires credentials/)
  const disabled = { ...openai, enabled: false }
  const registry = loadModelRegistry(environment([model, disabled], { OPENAI_API_KEY: undefined }))
  assert.equal(registry.models.length, 2)
  const rollback = loadModelRegistry(environment([openai], { LLM_ROUTING_ENABLED: 'false', OPENAI_API_KEY: undefined }))
  assert.equal(rollback.routingEnabled, false)
})

test('registry rejects invalid or duplicate models, missing approvals and invalid limits', () => {
  assert.throws(() => loadModelRegistry(environment([model, { ...model }])), /duplicate/)
  assert.throws(() => loadModelRegistry(environment([model, { ...model, id: 'other' }])), /duplicate/)
  assert.throws(() => loadModelRegistry(environment([{ ...model, contextWindowTokens: 100 }])), /maxOutputTokens/)
  assert.throws(() => loadModelRegistry(environment([{ ...model, maxInputTokens: 1001 }])), /maxInputTokens/)
  assert.throws(() => loadModelRegistry(environment([{ ...model, approved: false }])), /approved, usable model/)
  assert.throws(() => loadModelRegistry(environment([model], { LLM_DATA_CLASSIFICATION: undefined })), /LLM_DATA_CLASSIFICATION/)
  assert.throws(() => loadModelRegistry(environment([model], { LLM_MAX_INPUT_BYTES: '20', LLM_MAX_BODY_BYTES: '10' })), /must not exceed/)
  assert.throws(() => loadModelRegistry(environment([model], { LLM_ROUTING_ENABLED: 'yes' })), /true or false/)
  assert.throws(() => loadModelRegistry(environment([model], { LLM_MODELS: '{"secret":"do-not-log"' })), error => {
    assert.ok(error instanceof Error)
    assert.equal(error.message.includes('do-not-log'), false)
    return true
  })
})

test('request validation rejects whitespace-only required fields without changing valid input', () => {
  const valid = { storyTitle: ' Title ', summary: ' Summary ', acceptanceCriteria: ' Given a condition ' }
  assert.deepEqual(GenerateRequestSchema.parse(valid), valid)
  for (const field of ['storyTitle', 'summary', 'acceptanceCriteria'] as const) {
    assert.equal(GenerateRequestSchema.safeParse({ ...valid, [field]: ' \n\t ' }).success, false)
  }
})

test('case-only model output and both legacy and additive response shapes validate', () => {
  const cases = [{ id: 'TC-1', title: 'Title', steps: ['Do it'], expectedResult: 'Done', category: 'Positive' }]
  assert.deepEqual(GeneratedCasesSchema.parse({ cases, promptTokens: 999 }), { cases })
  const legacy = { cases, model: 'test-model', promptTokens: 5, completionTokens: 6 }
  assert.equal(GenerateResponseSchema.safeParse(legacy).success, true)
  assert.equal(GenerateResponseSchema.safeParse({
    ...legacy,
    routing: {
      requestId: 'request-1', provider: 'groq', model: 'test-model', complexity: 'simple',
      fallbackUsed: false, attemptCount: 1, usageAvailable: true
    }
  }).success, true)
  assert.equal(ApiErrorSchema.safeParse({ error: 'Failed' }).success, true)
  assert.equal(ApiErrorSchema.safeParse({ error: 'Busy', code: 'RATE_LIMITED', requestId: '1', retryAfterSeconds: 30 }).success, true)
  assert.equal(ApiErrorSchema.safeParse({ error: 'Busy', retryAfterSeconds: 3601 }).success, false)
})

test('classification applies exact token and nonempty-criteria boundaries', () => {
  const five = 'one\ntwo\nthree\nfour\nfive'
  assert.equal(classifyComplexity(2000, five), 'simple')
  assert.equal(classifyComplexity(2001, five), 'complex')
  assert.equal(classifyComplexity(2000, `${five}\n  \nsix`), 'complex')
  assert.equal(classifyComplexity(2000, `${five}\n  `), 'simple')
  assert.throws(() => classifyComplexity(0, ' \n\t'), /required/)
  assert.throws(() => classifyComplexity(Number.NaN, five), /unavailable/)
})

test('UTF-8 estimate includes both prompts and context fit applies the output reserve and margin', () => {
  assert.equal(estimateInputTokens('abc', 'é'), 133)
  assert.equal(fitsContext(model, 733), true)
  assert.equal(fitsContext(model, 734), false)
  assert.equal(fitsContext({ ...model, maxInputTokens: 500 }, 417), false)
  assert.equal(fitsContext(model, null), false)
  assert.equal(fitsContext(model, Number.POSITIVE_INFINITY), false)
})

test('routing filters by approval, classification, credential, tier, cost and context with stable ordering', () => {
  const candidates: ModelConfig[] = [
    { ...model, id: 'b', priority: 2 },
    { ...model, id: 'a', modelId: 'second', priority: 2 },
    { ...model, id: 'unapproved', modelId: 'third', approved: false },
    { ...model, id: 'restricted', modelId: 'fourth', approvedDataClassifications: ['confidential'] },
    { ...model, id: 'expensive', modelId: 'fifth', costRank: 4 },
    { ...model, id: 'small', modelId: 'sixth', contextWindowTokens: 300, maxInputTokens: 300 },
    { ...model, id: 'disabled', modelId: 'seventh', enabled: false },
    { ...model, id: 'complex', modelId: 'eighth', tiers: ['complex'] },
    { ...model, id: 'no-key', provider: 'anthropic', modelId: 'ninth', enabled: false }
  ]
  const registry = loadModelRegistry(environment(candidates, { ANTHROPIC_API_KEY: undefined }))
  const registryWithMissingKey = {
    ...registry,
    models: registry.models.map(item => item.id === 'no-key' ? { ...item, enabled: true } : item)
  }
  assert.deepEqual(selectCandidates(registryWithMissingKey, 'simple', 200).map(item => item.id), ['a', 'b'])
  assert.deepEqual(selectCandidates(registry, 'simple', null), [])
  assert.deepEqual(selectCandidates({ ...registry, dataClassification: 'public' }, 'simple', 200), [])
})
