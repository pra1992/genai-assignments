import { setTimeout as sleep } from 'node:timers/promises'
import { classifyProviderError, ProviderError, ProviderErrorKind } from '../llm/errors'
import { createChatModel, LangChainClient, ModelResponse } from '../llm/langchainClient'
import { ModelConfig, ModelRegistry } from '../llm/modelRegistry'
import { classifyComplexity, estimateInputTokens, selectCandidates } from '../llm/modelRouter'
import { GenerationMetrics } from '../observability/generationMetrics'
import { buildPrompt, SYSTEM_PROMPT } from '../prompt'
import { GeneratedCasesSchema, GenerationProgress, GenerateRequest, GenerateResponse, RoutingMetadata } from '../schemas'
import { GenerationError } from './generationError'

export class RequestCancelled extends Error {}

type Invoke = (model: ModelConfig, system: string, user: string, signal: AbortSignal) => Promise<ModelResponse>
type FallbackReason = NonNullable<RoutingMetadata['fallbackReason']>

const reasons: Partial<Record<ProviderErrorKind, FallbackReason>> = {
  rate_limit: 'rate_limit', unavailable: 'unavailable', timeout: 'timeout',
  context_limit: 'context_limit', invalid_output: 'invalid_output', provider_configuration: 'provider_configuration'
}

export class GenerationService {
  private readonly invoke: Invoke

  constructor(
    private readonly registry: ModelRegistry,
    env: NodeJS.ProcessEnv,
    private readonly metrics: GenerationMetrics,
    invoke?: Invoke,
    private readonly settings = { deadlineMs: 45000, attemptTimeoutMs: 15000, random: Math.random, now: Date.now }
  ) {
    this.invoke = invoke ?? ((model, system, user, signal) =>
      new LangChainClient(model, createChatModel(model, env)).generateTests(system, user, signal))
  }

  async generate(
    request: GenerateRequest,
    requestId: string,
    startedAt: number,
    signal: AbortSignal,
    onProgress?: (event: GenerationProgress) => Promise<void>
  ): Promise<GenerateResponse> {
    const deadline = startedAt + this.settings.deadlineMs
    const inputBytes = Object.values(request).reduce((sum, value) => sum + Buffer.byteLength(value ?? '', 'utf8'), 0)
    if (inputBytes > this.registry.maxInputBytes) throw new GenerationError(400, 'INVALID_REQUEST', 'Story input exceeds the configured size limit')
    const userPrompt = buildPrompt(request)
    const estimate = estimateInputTokens(SYSTEM_PROMPT, userPrompt)
    const complexity = classifyComplexity(estimate, request.acceptanceCriteria)
    const candidates = selectCandidates(this.registry, complexity, estimate)
    if (!candidates.length) {
      const suitable = this.registry.models.filter(model =>
        model.enabled && this.registry.credentialsAvailable[model.provider] &&
        model.tiers.includes(complexity) && model.costRank <= this.registry.maxCostRank)
      const approved = suitable.filter(model => model.approved && this.registry.dataClassification &&
        model.approvedDataClassifications.includes(this.registry.dataClassification))
      if (suitable.length && !approved.length) throw new GenerationError(403, 'ROUTING_NOT_ALLOWED', 'No provider is approved for this request')
      if (approved.length) throw new GenerationError(413, 'CONTEXT_LIMIT', 'Story exceeds the context limit of approved models')
      throw new GenerationError(503, 'PROVIDERS_UNAVAILABLE', 'No suitable model is available')
    }

    const failures: ProviderError[] = []
    let remaining = [...candidates]
    let firstSwitchReason: FallbackReason | undefined
    let lastFailure: ProviderError | undefined
    let current: ModelConfig | undefined
    let retries = 0
    let invalidOutputs = 0
    let attempts = 0

    while (remaining.length && attempts < 3) {
      if (signal.aborted) throw new RequestCancelled()
      if (this.settings.now() >= deadline) throw new GenerationError(504, 'GENERATION_TIMEOUT', 'Generation timed out')
      const previous = current
      current = remaining.shift()!
      const model = current
      attempts++
      if (onProgress) {
        const fields = { requestId, provider: model.provider, model: model.modelId, complexity, attempt: attempts }
        const switchReason = lastFailure ? reasons[lastFailure.kind] : undefined
        if (!previous) {
          await onProgress({ ...fields, type: 'selected' })
        } else if (previous.id !== model.id && switchReason) {
          await onProgress({
            ...fields, type: 'switching', previousProvider: previous.provider, previousModel: previous.modelId,
            reason: switchReason
          })
        } else if (lastFailure &&
          (lastFailure.kind === 'rate_limit' || lastFailure.kind === 'unavailable' || lastFailure.kind === 'timeout')) {
          await onProgress({ ...fields, type: 'retrying', reason: lastFailure.kind })
        }
      }
      if (signal.aborted) throw new RequestCancelled()
      if (this.settings.now() >= deadline) throw new GenerationError(504, 'GENERATION_TIMEOUT', 'Generation timed out')
      const attemptStart = this.settings.now()
      const attemptLimit = Math.min(this.settings.attemptTimeoutMs, deadline - attemptStart)
      const controller = new AbortController()
      const abort = () => controller.abort()
      signal.addEventListener('abort', abort, { once: true })
      if (signal.aborted) controller.abort()
      let timeout: ReturnType<typeof setTimeout> | undefined
      let rejectOnAbort: (() => void) | undefined
      try {
        const aborted = new Promise<never>((_, reject) => {
          rejectOnAbort = () => reject(new RequestCancelled())
          controller.signal.addEventListener('abort', rejectOnAbort, { once: true })
          if (controller.signal.aborted) rejectOnAbort()
        })
        timeout = setTimeout(() => controller.abort(), attemptLimit)
        const response = await Promise.race([this.invoke(model, SYSTEM_PROMPT, userPrompt, controller.signal), aborted])
        if (signal.aborted) throw new RequestCancelled()
        if (this.settings.now() >= deadline) throw new GenerationError(504, 'GENERATION_TIMEOUT', 'Generation timed out')
        let parsed: unknown
        try {
          parsed = JSON.parse(response.content)
        } catch {
          throw new ProviderError('invalid_output')
        }
        const cases = GeneratedCasesSchema.safeParse(parsed)
        if (!cases.success) throw new ProviderError('invalid_output')
        this.metrics.record({
          event: 'attempt', requestId, complexity, provider: model.provider, modelId: model.id,
          attempt: attempts, outcome: 'success', durationMs: this.settings.now() - attemptStart,
          ...(response.usageAvailable ? { promptTokens: response.promptTokens, completionTokens: response.completionTokens } : {})
        })
        return {
          ...cases.data, model: response.model, promptTokens: response.promptTokens, completionTokens: response.completionTokens,
          routing: {
            requestId, provider: model.provider, model: response.model, complexity,
            fallbackUsed: firstSwitchReason !== undefined,
            ...(firstSwitchReason ? { fallbackReason: firstSwitchReason } : {}),
            attemptCount: attempts, usageAvailable: response.usageAvailable
          }
        }
      } catch (error) {
        if (signal.aborted || error instanceof GenerationError || this.settings.now() >= deadline) {
          this.metrics.record({
            event: 'attempt', requestId, complexity, provider: model.provider, modelId: model.id,
            attempt: attempts, outcome: signal.aborted ? 'cancelled' : 'deadline',
            durationMs: this.settings.now() - attemptStart
          })
          if (signal.aborted) throw new RequestCancelled()
          throw new GenerationError(504, 'GENERATION_TIMEOUT', 'Generation timed out')
        }
        const failure = controller.signal.aborted ? new ProviderError('timeout') : classifyProviderError(error)
        failures.push(failure)
        lastFailure = failure
        this.metrics.record({
          event: 'attempt', requestId, complexity, provider: model.provider, modelId: model.id,
          attempt: attempts, outcome: failure.kind, durationMs: this.settings.now() - attemptStart
        })
        if (failure.kind === 'refusal') throw new GenerationError(422, 'CONTENT_REFUSED', 'The request was refused by the provider')
        if (failure.kind === 'invalid_request') throw new GenerationError(400, 'INVALID_REQUEST', 'The request cannot be processed')
        if (failure.kind === 'unknown') break
        if (failure.kind === 'invalid_output' && ++invalidOutputs >= 2) break
        if (failure.kind === 'context_limit') {
          remaining = remaining.filter(candidate => candidate.contextWindowTokens > model.contextWindowTokens)
          if (!remaining.length) throw new GenerationError(413, 'CONTEXT_LIMIT', 'Story exceeds available model context limits')
        }
        if (failure.kind === 'rate_limit') {
          const different = remaining.findIndex(candidate => candidate.provider !== model.provider)
          if (different > 0) remaining.unshift(remaining.splice(different, 1)[0])
        }

        if (remaining.length && attempts < 3) {
          const reason = reasons[failure.kind]
          if (reason) {
            firstSwitchReason ??= reason
            this.metrics.record({ event: 'fallback', requestId, complexity, provider: model.provider, outcome: reason })
          }
          continue
        }

        const retryable = failure.kind === 'rate_limit' || failure.kind === 'unavailable' || failure.kind === 'timeout'
        if (!remaining.length && attempts < 3 && retries === 0 && retryable &&
          (failure.kind !== 'rate_limit' || failure.retryAfterSeconds !== undefined)) {
          const delay = Math.ceil(250 + this.settings.random() * 250 + (failure.retryAfterSeconds ?? 0) * 1000)
          if (this.settings.now() + delay < deadline) {
            retries++
            try {
              await sleep(delay, undefined, { signal })
            } catch {
              if (signal.aborted) throw new RequestCancelled()
              throw new GenerationError(500, 'INTERNAL_ERROR', 'Generation failed')
            }
            remaining.push(model)
          }
        }
      } finally {
        if (timeout) clearTimeout(timeout)
        signal.removeEventListener('abort', abort)
        if (rejectOnAbort) controller.signal.removeEventListener('abort', rejectOnAbort)
      }
    }

    if (signal.aborted) throw new RequestCancelled()
    if (this.settings.now() >= deadline) throw new GenerationError(504, 'GENERATION_TIMEOUT', 'Generation timed out')
    if (failures.length && failures.every(failure => failure.kind === 'rate_limit')) {
      throw new GenerationError(429, 'RATE_LIMITED', 'Model providers are rate limited', lastFailure?.retryAfterSeconds)
    }
    if (failures.length && failures.every(failure => failure.kind === 'invalid_output')) {
      throw new GenerationError(502, 'INVALID_MODEL_OUTPUT', 'Providers did not return valid test cases')
    }
    throw new GenerationError(503, 'PROVIDERS_UNAVAILABLE', 'Model providers are unavailable')
  }
}
