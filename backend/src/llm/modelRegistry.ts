import { z } from 'zod'

const ProviderSchema = z.enum(['groq', 'openai', 'anthropic'])
const DataClassificationSchema = z.enum(['public', 'internal', 'confidential'])
const TaskTierSchema = z.enum(['simple', 'complex'])
const PositiveIntegerSchema = z.number().int().positive().safe()

const ModelSchema = z.object({
  id: z.string().trim().min(1),
  provider: ProviderSchema,
  modelId: z.string().trim().min(1),
  enabled: z.boolean(),
  approved: z.boolean(),
  approvedDataClassifications: z.array(DataClassificationSchema).min(1),
  tiers: z.array(TaskTierSchema).min(1),
  contextWindowTokens: PositiveIntegerSchema,
  maxInputTokens: PositiveIntegerSchema.optional(),
  maxOutputTokens: PositiveIntegerSchema,
  costRank: z.number().int().nonnegative().safe(),
  priority: z.number().int().nonnegative().safe()
}).strict().superRefine((model, context) => {
  if (model.maxOutputTokens >= model.contextWindowTokens) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['maxOutputTokens'], message: 'must be less than context window' })
  }
  if (model.maxInputTokens !== undefined && model.maxInputTokens > model.contextWindowTokens) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['maxInputTokens'], message: 'must not exceed context window' })
  }
})

export type Provider = z.infer<typeof ProviderSchema>
export type DataClassification = z.infer<typeof DataClassificationSchema>
export type TaskTier = z.infer<typeof TaskTierSchema>
export type ModelConfig = z.infer<typeof ModelSchema>

export interface ModelRegistry {
  routingEnabled: boolean
  dataClassification?: DataClassification
  maxInputBytes: number
  maxBodyBytes: number
  maxCostRank: number
  groqModel: string
  groqBaseUrl: string
  credentialsAvailable: Record<Provider, boolean>
  models: ModelConfig[]
}

function integerSetting(value: string | undefined, defaultValue: number, name: string, minimum: number): number {
  if (value === undefined) return defaultValue
  if (!/^\d+$/.test(value)) throw new Error(`${name} must be a non-negative integer`)
  const parsed = Number(value)
  if (!Number.isSafeInteger(parsed) || parsed < minimum) {
    throw new Error(`${name} is outside the allowed range`)
  }
  return parsed
}

function routingFlag(value: string | undefined): boolean {
  if (value === undefined || value === 'false') return false
  if (value === 'true') return true
  throw new Error('LLM_ROUTING_ENABLED must be true or false')
}

export function loadModelRegistry(env: NodeJS.ProcessEnv): ModelRegistry {
  const routingEnabled = routingFlag(env.LLM_ROUTING_ENABLED)
  const classificationResult = DataClassificationSchema.optional().safeParse(env.LLM_DATA_CLASSIFICATION || undefined)
  if (!classificationResult.success || (routingEnabled && !classificationResult.data)) {
    throw new Error('LLM_DATA_CLASSIFICATION must be public, internal or confidential when routing is enabled')
  }

  const maxInputBytes = integerSetting(env.LLM_MAX_INPUT_BYTES, 50000, 'LLM_MAX_INPUT_BYTES', 1)
  const maxBodyBytes = integerSetting(env.LLM_MAX_BODY_BYTES, 10485760, 'LLM_MAX_BODY_BYTES', 1)
  const maxCostRank = integerSetting(env.LLM_MAX_COST_RANK, 3, 'LLM_MAX_COST_RANK', 0)
  if (maxInputBytes > maxBodyBytes) {
    throw new Error('LLM_MAX_INPUT_BYTES must not exceed LLM_MAX_BODY_BYTES')
  }

  const groqModel = env.groq_MODEL || 'llama3-8b-8192'
  const groqBaseUrl = env.groq_API_BASE || 'https://api.groq.com/openai/v1'
  const credentialsAvailable: Record<Provider, boolean> = {
    groq: Boolean(env.groq_API_KEY?.trim()),
    openai: Boolean(env.OPENAI_API_KEY?.trim()),
    anthropic: Boolean(env.ANTHROPIC_API_KEY?.trim())
  }

  let rawModels: unknown
  try {
    rawModels = JSON.parse(env.LLM_MODELS || '[]')
  } catch {
    throw new Error('LLM_MODELS must contain a JSON array')
  }
  if (!Array.isArray(rawModels)) throw new Error('LLM_MODELS must contain a JSON array')

  const models: ModelConfig[] = []
  const ids = new Set<string>()
  const providerModels = new Set<string>()
  for (const [index, rawModel] of rawModels.entries()) {
    const candidate = rawModel && typeof rawModel === 'object' && !Array.isArray(rawModel)
      ? rawModel as Record<string, unknown>
      : rawModel
    const resolved = candidate && typeof candidate === 'object' && !Array.isArray(candidate) &&
      candidate.provider === 'groq' && candidate.modelId === undefined
      ? { ...candidate, modelId: groqModel }
      : candidate
    const result = ModelSchema.safeParse(resolved)
    if (!result.success) {
      const field = result.error.issues[0]?.path.join('.') || 'entry'
      throw new Error(`LLM_MODELS entry ${index} has invalid ${field}`)
    }
    const model = result.data
    if (ids.has(model.id) || providerModels.has(`${model.provider}\0${model.modelId}`)) {
      throw new Error('LLM_MODELS contains a duplicate model ID or provider/model pair')
    }
    if (routingEnabled && model.enabled && !credentialsAvailable[model.provider]) {
      throw new Error(`LLM_MODELS entry ${index} requires credentials for its enabled provider`)
    }
    ids.add(model.id)
    providerModels.add(`${model.provider}\0${model.modelId}`)
    models.push(model)
  }

  if (routingEnabled && !models.some(model =>
    model.enabled && model.approved && model.costRank <= maxCostRank &&
    classificationResult.data !== undefined &&
    model.approvedDataClassifications.includes(classificationResult.data) &&
    credentialsAvailable[model.provider]
  )) {
    throw new Error('LLM_MODELS must contain at least one approved, usable model for the configured data classification and cost rank')
  }

  return {
    routingEnabled,
    dataClassification: classificationResult.data,
    maxInputBytes,
    maxBodyBytes,
    maxCostRank,
    groqModel,
    groqBaseUrl,
    credentialsAvailable,
    models
  }
}
