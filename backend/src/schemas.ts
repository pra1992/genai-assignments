import { z } from 'zod'

export const GenerateRequestSchema = z.object({
  storyTitle: z.string().refine(value => value.trim().length > 0, 'Story title is required'),
  summary: z.string().refine(value => value.trim().length > 0, 'Summary is required'),
  acceptanceCriteria: z.string().refine(value => value.trim().length > 0, 'Acceptance criteria is required'),
  description: z.string().optional(),
  additionalInfo: z.string().optional()
})

export const TestCaseSchema = z.object({
  id: z.string(),
  title: z.string(),
  steps: z.array(z.string()),
  testData: z.string().optional(),
  expectedResult: z.string(),
  category: z.string()
})

export const GeneratedCasesSchema = z.object({
  cases: z.array(TestCaseSchema)
})

export const RoutingMetadataSchema = z.object({
  requestId: z.string().min(1),
  provider: z.enum(['groq', 'openai', 'anthropic']),
  model: z.string().min(1),
  complexity: z.enum(['simple', 'complex']),
  fallbackUsed: z.boolean(),
  fallbackReason: z.enum([
    'rate_limit', 'unavailable', 'timeout', 'context_limit', 'invalid_output', 'provider_configuration'
  ]).optional(),
  attemptCount: z.number().int().positive(),
  usageAvailable: z.boolean()
})

export const GenerateResponseSchema = GeneratedCasesSchema.extend({
  model: z.string().optional(),
  promptTokens: z.number(),
  completionTokens: z.number(),
  routing: RoutingMetadataSchema.optional()
})

export const ApiErrorCodeSchema = z.enum([
  'INVALID_REQUEST', 'ROUTING_NOT_ALLOWED', 'CONTEXT_LIMIT', 'CONTENT_REFUSED',
  'RATE_LIMITED', 'INVALID_MODEL_OUTPUT', 'PROVIDERS_UNAVAILABLE', 'GENERATION_TIMEOUT', 'INTERNAL_ERROR'
])

export const ApiErrorSchema = z.object({
  error: z.string(),
  code: ApiErrorCodeSchema.optional(),
  requestId: z.string().min(1).optional(),
  retryAfterSeconds: z.number().int().nonnegative().max(3600).optional()
})

const ProgressFieldsSchema = z.object({
  requestId: z.string().min(1),
  provider: z.enum(['groq', 'openai', 'anthropic']),
  model: z.string().min(1),
  complexity: z.enum(['simple', 'complex']),
  attempt: z.number().int().min(1).max(3)
})

export const GenerationProgressSchema = z.discriminatedUnion('type', [
  ProgressFieldsSchema.extend({ type: z.literal('selected') }),
  ProgressFieldsSchema.extend({
    type: z.literal('switching'),
    previousProvider: z.enum(['groq', 'openai', 'anthropic']),
    previousModel: z.string().min(1),
    reason: RoutingMetadataSchema.shape.fallbackReason.unwrap()
  }),
  ProgressFieldsSchema.extend({
    type: z.literal('retrying'),
    reason: z.enum(['rate_limit', 'unavailable', 'timeout'])
  })
])

// Type exports
export type GenerationProgress = z.infer<typeof GenerationProgressSchema>
export type GenerateRequest = z.infer<typeof GenerateRequestSchema>
export type TestCase = z.infer<typeof TestCaseSchema>
export type GenerateResponse = z.infer<typeof GenerateResponseSchema>
export type RoutingMetadata = z.infer<typeof RoutingMetadataSchema>
export type ApiErrorCode = z.infer<typeof ApiErrorCodeSchema>