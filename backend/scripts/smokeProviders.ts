import path from 'node:path'
import dotenv from 'dotenv'
import { classifyProviderError } from '../src/llm/errors'
import { createChatModel, LangChainClient } from '../src/llm/langchainClient'
import { loadModelRegistry, Provider } from '../src/llm/modelRegistry'
import { classifyComplexity, estimateInputTokens, selectCandidates } from '../src/llm/modelRouter'
import { buildPrompt, SYSTEM_PROMPT } from '../src/prompt'
import { GeneratedCasesSchema } from '../src/schemas'

const envResult = dotenv.config({ path: path.join(__dirname, '../../.env') })

class SmokeSetupError extends Error {}

async function main(): Promise<void> {
  const run = process.argv.includes('--run')
  if (run && !process.argv.includes('--confirm-cost')) {
    throw new SmokeSetupError('Live smoke tests require both --run and --confirm-cost')
  }
  if (envResult.error && process.env.LLM_ROUTING_ENABLED !== 'true') {
    throw new SmokeSetupError('Could not read the root .env file; configure the environment before running this check')
  }
  let registry
  try {
    registry = loadModelRegistry(process.env)
  } catch {
    throw new SmokeSetupError('Invalid model policy or missing provider credentials; check LLM_MODELS and enabled provider keys')
  }
  if (!registry.routingEnabled) throw new SmokeSetupError('LLM_ROUTING_ENABLED must be true for the provider smoke check')
  const request = {
    storyTitle: 'Synthetic sign-in example',
    summary: 'A sample user signs in to a demonstration application',
    acceptanceCriteria: 'Valid credentials grant access; invalid credentials display an error.'
  }
  const prompt = buildPrompt(request)
  const estimate = estimateInputTokens(SYSTEM_PROMPT, prompt)
  const complexity = classifyComplexity(estimate, request.acceptanceCriteria)
  const eligible = selectCandidates(registry, complexity, estimate)
  const providers: Provider[] = ['groq', 'openai', 'anthropic']
  let blocked = false
  for (const provider of providers) {
    const enabled = registry.models.some(model => model.provider === provider && model.enabled)
    if (!enabled) {
      console.log(`${provider}: disabled`)
      continue
    }
    const model = eligible.find(candidate => candidate.provider === provider)
    if (!model) {
      console.log(`${provider}: blocked (no approved eligible model for the synthetic request)`)
      blocked = true
      continue
    }
    if (!run) {
      console.log(`${provider}: eligible (no provider call made)`)
      continue
    }
    const signal = AbortSignal.timeout(15000)
    try {
      const response = await new LangChainClient(model, createChatModel(model, process.env))
        .generateTests(SYSTEM_PROMPT, prompt, signal)
      const parsed: unknown = JSON.parse(response.content)
      if (!GeneratedCasesSchema.safeParse(parsed).success) throw new Error('Invalid model output')
      console.log(`${provider}: passed; usage ${response.usageAvailable ? 'reported' : 'unavailable'}`)
    } catch (error) {
      const failure = classifyProviderError(error)
      console.error(`${provider}: failed (${signal.aborted ? 'timeout' : failure.kind})`)
      blocked = true
    }
  }
  if (blocked) process.exitCode = 1
}

main().catch((error: unknown) => {
  console.error(error instanceof SmokeSetupError ? error.message : 'Provider smoke check failed unexpectedly')
  process.exitCode = 1
})
