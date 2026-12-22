import { ModelConfig, ModelRegistry, TaskTier } from './modelRegistry'

const MESSAGE_OVERHEAD_TOKENS = 128

export function estimateInputTokens(systemPrompt: string, userPrompt: string): number {
  const total = Buffer.byteLength(systemPrompt, 'utf8') +
    Buffer.byteLength(userPrompt, 'utf8') + MESSAGE_OVERHEAD_TOKENS
  if (!Number.isSafeInteger(total)) throw new Error('Input token estimate is unavailable')
  return total
}

export function classifyComplexity(estimatedInputTokens: number, acceptanceCriteria: string): TaskTier {
  if (!Number.isSafeInteger(estimatedInputTokens) || estimatedInputTokens < 0) {
    throw new Error('Input token estimate is unavailable')
  }
  const criteriaLines = acceptanceCriteria.split(/\r\n|\r|\n/).filter(line => line.trim().length > 0).length
  if (criteriaLines === 0) throw new Error('Acceptance criteria are required')
  return estimatedInputTokens <= 2000 && criteriaLines <= 5 ? 'simple' : 'complex'
}

export function fitsContext(model: ModelConfig, estimatedInputTokens: number | null): boolean {
  if (estimatedInputTokens === null || !Number.isSafeInteger(estimatedInputTokens) || estimatedInputTokens < 0) {
    return false
  }
  const inputWithMargin = Math.ceil(estimatedInputTokens * 1.2)
  const totalWithMargin = Math.ceil((estimatedInputTokens + model.maxOutputTokens) * 1.2)
  return Number.isSafeInteger(inputWithMargin) && Number.isSafeInteger(totalWithMargin) &&
    inputWithMargin <= (model.maxInputTokens ?? model.contextWindowTokens) &&
    totalWithMargin <= model.contextWindowTokens
}

export function selectCandidates(
  registry: ModelRegistry,
  tier: TaskTier,
  estimatedInputTokens: number | null
): ModelConfig[] {
  const dataClassification = registry.dataClassification
  if (!dataClassification) return []
  return registry.models.filter(model =>
    model.enabled &&
    model.approved &&
    registry.credentialsAvailable[model.provider] &&
    model.approvedDataClassifications.includes(dataClassification) &&
    model.tiers.includes(tier) &&
    model.costRank <= registry.maxCostRank &&
    fitsContext(model, estimatedInputTokens)
  ).sort((a, b) => a.priority - b.priority || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
}
