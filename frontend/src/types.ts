export interface GenerateRequest {
  storyTitle: string
  summary: string
  acceptanceCriteria: string
  description?: string
  additionalInfo?: string
}

export interface JiraStory {
  id: string
  key: string
  summary: string
  status: string
  issueType: string
  url?: string
}

export interface TestCase {
  id: string
  title: string
  steps: string[]
  testData?: string
  expectedResult: string
  category: string
}

export interface RoutingMetadata {
  requestId: string
  provider: string
  model: string
  complexity: string
  fallbackUsed: boolean
  fallbackReason?: string
  attemptCount: number
  usageAvailable: boolean
}

export type FallbackReason =
  | 'rate_limit' | 'unavailable' | 'timeout'
  | 'context_limit' | 'invalid_output' | 'provider_configuration'

interface ProgressFields {
  requestId: string
  provider: 'groq' | 'openai' | 'anthropic'
  model: string
  complexity: 'simple' | 'complex'
  attempt: number
}

export type GenerationProgress =
  | (ProgressFields & { type: 'selected' })
  | (ProgressFields & {
      type: 'switching'
      previousProvider: ProgressFields['provider']
      previousModel: string
      reason: FallbackReason
    })
  | (ProgressFields & { type: 'retrying'; reason: 'rate_limit' | 'unavailable' | 'timeout' })

export type KnownApiErrorCode =
  | 'INVALID_REQUEST'
  | 'ROUTING_NOT_ALLOWED'
  | 'CONTEXT_LIMIT'
  | 'CONTENT_REFUSED'
  | 'RATE_LIMITED'
  | 'INVALID_MODEL_OUTPUT'
  | 'PROVIDERS_UNAVAILABLE'
  | 'GENERATION_TIMEOUT'
  | 'INTERNAL_ERROR'

export interface ApiError {
  error: string
  code?: string
  requestId?: string
  retryAfterSeconds?: number
}

export interface GenerateResponse {
  cases: TestCase[]
  model?: string
  promptTokens: number
  completionTokens: number
  routing?: RoutingMetadata
}

export type KnownJiraErrorCode =
  | 'JIRA_INVALID_REQUEST'
  | 'JIRA_AUTH_FAILED'
  | 'JIRA_SESSION_INVALID'
  | 'JIRA_SESSION_EXPIRED'
  | 'JIRA_FORBIDDEN'
  | 'JIRA_NOT_FOUND'
  | 'JIRA_RATE_LIMITED'
  | 'JIRA_CONFIGURATION_ERROR'
  | 'JIRA_INVALID_RESPONSE'
  | 'JIRA_UNAVAILABLE'
  | 'JIRA_SESSION_CAPACITY'
  | 'JIRA_TIMEOUT'
  | 'JIRA_INTERNAL_ERROR'

export interface JiraApiErrorShape {
  error: string
  code?: KnownJiraErrorCode
  requestId?: string
  retryAfterSeconds?: number
}

export interface JiraSession {
  sessionId: string
  expiresAt: string
}

export interface JiraProject {
  id: string
  key: string
  name: string
}

export interface JiraProjectPage {
  projects: JiraProject[]
  pagination: {
    startAt: number
    maxResults: number
    isLast: boolean
    nextStartAt?: number
  }
}

export interface JiraStorySummary {
  id: string
  key: string
  summary: string
  status: string
  issueType: string
  url: string
}

export interface JiraStoryPage {
  stories: JiraStorySummary[]
  isLast: boolean
  nextPageToken?: string
}

export interface JiraStoryDetail {
  id: string
  key: string
  storyTitle: string
  summary: string
  acceptanceCriteria: string
  description: string
  additionalInfo: string
  status: string
  issueType: string
  url: string
}

export interface JiraStoryDetailResponse {
  story: JiraStoryDetail
  missingFields: string[]
}