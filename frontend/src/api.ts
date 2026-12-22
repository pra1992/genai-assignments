import {
  GenerationProgress,
  GenerateRequest,
  GenerateResponse,
  JiraProjectPage,
  JiraSession,
  JiraStory,
  JiraStoryDetailResponse,
  JiraStoryPage,
  KnownApiErrorCode,
  KnownJiraErrorCode
} from './types'

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || 'http://localhost:8090/api'

const genericMessage = 'Generation failed. Please try again later.'
const errorMessages: Record<KnownApiErrorCode, string> = {
  INVALID_REQUEST: 'Please check the required fields and story length, then try again.',
  ROUTING_NOT_ALLOWED: 'Generation is not permitted for the configured providers. Contact the operator.',
  CONTEXT_LIMIT: 'The story is too long for the available models. Please shorten it.',
  CONTENT_REFUSED: 'The request could not be processed under the provider content policy.',
  RATE_LIMITED: 'The service is busy. Please try again later.',
  INVALID_MODEL_OUTPUT: 'A valid test-case response could not be produced. Please try again.',
  PROVIDERS_UNAVAILABLE: 'Generation is temporarily unavailable. Please try again later.',
  GENERATION_TIMEOUT: 'Generation timed out. Please try again later.',
  INTERNAL_ERROR: genericMessage
}

export class GenerationApiError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly code?: KnownApiErrorCode,
    readonly requestId?: string,
    readonly retryAfterSeconds?: number
  ) {
    super(message)
    this.name = 'GenerationApiError'
  }
}

function isKnownApiErrorCode(code: string): code is KnownApiErrorCode {
  return Object.prototype.hasOwnProperty.call(errorMessages, code)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function generationError(data: unknown, status: number): GenerationApiError {
  if (!isRecord(data)) {
    return new GenerationApiError(genericMessage, status)
  }
  const code = typeof data.code === 'string' && isKnownApiErrorCode(data.code) ? data.code : undefined
  const requestId = typeof data.requestId === 'string' && /^[a-zA-Z0-9._:-]{1,128}$/.test(data.requestId)
    ? data.requestId : undefined
  const retryAfterSeconds = typeof data.retryAfterSeconds === 'number' &&
    Number.isInteger(data.retryAfterSeconds) && data.retryAfterSeconds >= 0 && data.retryAfterSeconds <= 3600
    ? data.retryAfterSeconds : undefined
  return new GenerationApiError(code ? errorMessages[code] : genericMessage, status, code, requestId, retryAfterSeconds)
}

async function generationHttpError(response: Response): Promise<GenerationApiError> {
  try {
    return generationError(await response.json(), response.status)
  } catch {
    return new GenerationApiError(genericMessage, response.status)
  }
}

function isProvider(value: unknown): value is GenerationProgress['provider'] {
  return value === 'groq' || value === 'openai' || value === 'anthropic'
}

function isProgress(value: unknown): value is GenerationProgress {
  if (!isRecord(value) || typeof value.requestId !== 'string' || !/^[a-zA-Z0-9._:-]{1,128}$/.test(value.requestId) ||
    !isProvider(value.provider) || typeof value.model !== 'string' || !value.model.trim() || value.model.length > 200 ||
    (value.complexity !== 'simple' && value.complexity !== 'complex') ||
    typeof value.attempt !== 'number' || !Number.isInteger(value.attempt) || value.attempt < 1 || value.attempt > 3) return false
  if (value.type === 'selected') return true
  if (value.type === 'retrying') return ['rate_limit', 'unavailable', 'timeout'].includes(String(value.reason))
  return value.type === 'switching' && isProvider(value.previousProvider) &&
    typeof value.previousModel === 'string' && value.previousModel.trim().length > 0 && value.previousModel.length <= 200 &&
    ['rate_limit', 'unavailable', 'timeout', 'context_limit', 'invalid_output', 'provider_configuration'].includes(String(value.reason))
}

function isResult(value: unknown): value is GenerateResponse {
  return isRecord(value) && Array.isArray(value.cases) &&
    typeof value.promptTokens === 'number' && Number.isFinite(value.promptTokens) && value.promptTokens >= 0 &&
    typeof value.completionTokens === 'number' && Number.isFinite(value.completionTokens) && value.completionTokens >= 0 &&
    (value.model === undefined || typeof value.model === 'string') &&
    value.cases.every(item => isRecord(item) && typeof item.id === 'string' && typeof item.title === 'string' &&
      Array.isArray(item.steps) && item.steps.every(step => typeof step === 'string') &&
      typeof item.expectedResult === 'string' && typeof item.category === 'string' &&
      (item.testData === undefined || typeof item.testData === 'string'))
}

async function readGenerationStream(
  response: Response, signal?: AbortSignal, onProgress?: (progress: GenerationProgress) => void
): Promise<GenerateResponse> {
  if (!response.body) throw new GenerationApiError(genericMessage)
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let previous: GenerationProgress | undefined
  try {
    while (true) {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
      const chunk = await reader.read()
      buffer += decoder.decode(chunk.value, { stream: !chunk.done })
      let boundary = /\r?\n\r?\n/.exec(buffer)
      while (boundary) {
        if (boundary.index > 1048576) throw new GenerationApiError(genericMessage)
        const frame = buffer.slice(0, boundary.index)
        buffer = buffer.slice(boundary.index + boundary[0].length)
        const lines = frame.split(/\r?\n/)
        const event = lines.find(line => line.startsWith('event:'))?.slice(6).trim()
        if (event === 'progress' || event === 'result' || event === 'error') {
          const data: unknown = JSON.parse(lines.filter(line => line.startsWith('data:')).map(line => {
            const content = line.slice(5)
            return content.startsWith(' ') ? content.slice(1) : content
          }).join('\n'))
          if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
          if (event === 'error') {
            throw generationError(data, isRecord(data) && typeof data.status === 'number' &&
              Number.isInteger(data.status) && data.status >= 400 && data.status <= 599 ? data.status : 500)
          }
          if (event === 'result') {
            if (!isResult(data)) throw new GenerationApiError(genericMessage)
            return data
          }
          if (!isProgress(data) || (previous
            ? data.requestId !== previous.requestId || data.attempt !== previous.attempt + 1 || data.type === 'selected'
            : data.type !== 'selected' || data.attempt !== 1)) throw new GenerationApiError(genericMessage)
          previous = data
          onProgress?.(data)
        }
        boundary = /\r?\n\r?\n/.exec(buffer)
      }
      if (buffer.length > 1048576 || chunk.done) throw new GenerationApiError(genericMessage)
    }
  } catch (error) {
    if (signal?.aborted || error instanceof GenerationApiError) throw error
    throw new GenerationApiError(genericMessage)
  } finally {
    try {
      await reader.cancel()
    } catch {
      if (!signal?.aborted) console.error('Generation stream cleanup failed')
    }
    reader.releaseLock()
  }
}

export async function generateTests(
  request: GenerateRequest, signal?: AbortSignal, onProgress?: (progress: GenerationProgress) => void
): Promise<GenerateResponse> {
  let response: Response
  try {
    response = await fetch(`${API_BASE_URL}/generate-tests`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(onProgress ? { Accept: 'text/event-stream' } : {}),
      },
      body: JSON.stringify(request),
      signal,
    })
  } catch (error) {
    if (signal?.aborted) throw error
    throw new GenerationApiError(genericMessage)
  }
  if (!response.ok) throw await generationHttpError(response)
  if (response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() === 'text/event-stream') {
    return readGenerationStream(response, signal, onProgress)
  }
  try {
    const data: GenerateResponse = await response.json()
    return data
  } catch {
    throw new GenerationApiError(genericMessage, response.status)
  }
}

export async function connectJira(): Promise<{ connected: boolean; stories: JiraStory[] }> {
  try {
    const response = await fetch(`${API_BASE_URL}/jira/connect`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      }
    })

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({ error: 'Unknown error' }))
      throw new Error(errorData.error || `HTTP error! status: ${response.status}`)
    }

    const data: { connected: boolean; stories: JiraStory[] } = await response.json()
    return data
  } catch (error) {
    console.error('Error connecting to JIRA:', error)
    throw error instanceof Error ? error : new Error('Unknown error occurred while connecting to JIRA')
  }
}

const jiraErrorMessages: Record<KnownJiraErrorCode, string> = {
  JIRA_INVALID_REQUEST: 'Please check the Jira request and try again.',
  JIRA_AUTH_FAILED: 'Jira authentication failed. Check the account email and API token.',
  JIRA_SESSION_INVALID: 'Reconnect to Jira. The session is no longer valid.',
  JIRA_SESSION_EXPIRED: 'Reconnect to Jira. The session has expired.',
  JIRA_FORBIDDEN: 'The Jira account does not have access to this resource.',
  JIRA_NOT_FOUND: 'The selected Jira resource was not found.',
  JIRA_RATE_LIMITED: 'Jira is busy. Please try again later.',
  JIRA_CONFIGURATION_ERROR: 'Jira is not configured correctly. Contact the operator.',
  JIRA_INVALID_RESPONSE: 'Jira returned an unexpected response. Please try again.',
  JIRA_UNAVAILABLE: 'Jira is temporarily unavailable. Please try again later.',
  JIRA_SESSION_CAPACITY: 'Too many Jira sessions are active. Please try again later.',
  JIRA_TIMEOUT: 'The Jira request timed out. Please try again.',
  JIRA_INTERNAL_ERROR: 'The Jira request could not be completed.'
}

export class JiraApiError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly code?: KnownJiraErrorCode,
    readonly requestId?: string,
    readonly retryAfterSeconds?: number
  ) {
    super(message)
    this.name = 'JiraApiError'
  }
}

function jiraError(data: unknown, status: number): JiraApiError {
  if (!isRecord(data)) return new JiraApiError('The Jira request could not be completed.', status)
  const code = typeof data.code === 'string' &&
    Object.prototype.hasOwnProperty.call(jiraErrorMessages, data.code)
    ? data.code as KnownJiraErrorCode : undefined
  const requestId = typeof data.requestId === 'string' &&
    /^[a-zA-Z0-9._:-]{1,128}$/.test(data.requestId) ? data.requestId : undefined
  const retryAfterSeconds = typeof data.retryAfterSeconds === 'number' &&
    Number.isInteger(data.retryAfterSeconds) && data.retryAfterSeconds >= 0 && data.retryAfterSeconds <= 300
    ? data.retryAfterSeconds : undefined
  return new JiraApiError(code ? jiraErrorMessages[code] : 'The Jira request could not be completed.',
    status, code, requestId, retryAfterSeconds)
}

async function jiraHttpError(response: Response): Promise<JiraApiError> {
  try {
    return jiraError(await response.json(), response.status)
  } catch {
    return new JiraApiError('The Jira request could not be completed.', response.status)
  }
}

function isSessionId(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value)
}

function jiraSession(value: unknown): JiraSession {
  if (!isRecord(value) || !isSessionId(value.sessionId) ||
      typeof value.expiresAt !== 'string' || !Number.isFinite(Date.parse(value.expiresAt))) {
    throw new JiraApiError('Jira returned an invalid session response.')
  }
  return { sessionId: value.sessionId, expiresAt: value.expiresAt }
}

export async function createJiraSession(email: string, apiToken: string, signal?: AbortSignal): Promise<JiraSession> {
  let response: Response
  try {
    response = await fetch(`${API_BASE_URL}/jira/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: email.trim(), apiToken: apiToken.trim() }),
      signal
    })
  } catch (error) {
    if (signal?.aborted) throw error
    throw new JiraApiError('The Jira request could not be completed.')
  }
  if (!response.ok) throw await jiraHttpError(response)
  try {
    return jiraSession(await response.json())
  } catch (error) {
    if (error instanceof JiraApiError) throw error
    throw new JiraApiError('Jira returned an invalid session response.', response.status)
  }
}

export async function revokeJiraSession(sessionId: string, signal?: AbortSignal): Promise<void> {
  if (!isSessionId(sessionId)) throw new JiraApiError('Reconnect to Jira. A valid session is required.', 401, 'JIRA_SESSION_INVALID')
  let response: Response
  try {
    response = await fetch(`${API_BASE_URL}/jira/sessions/current`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${sessionId}` },
      signal
    })
  } catch (error) {
    if (signal?.aborted) throw error
    throw new JiraApiError('The Jira request could not be completed.')
  }
  if (!response.ok) throw await jiraHttpError(response)
}

export async function listJiraProjects(
  sessionId: string, startAt = 0, maxResults = 50, signal?: AbortSignal
): Promise<JiraProjectPage> {
  if (!isSessionId(sessionId)) throw new JiraApiError('Reconnect to Jira. A valid session is required.', 401, 'JIRA_SESSION_INVALID')
  if (!Number.isSafeInteger(startAt) || startAt < 0 || startAt > 100000 ||
      !Number.isInteger(maxResults) || maxResults < 1 || maxResults > 50) {
    throw new JiraApiError('Please check the Jira project paging values.', 400, 'JIRA_INVALID_REQUEST')
  }
  let response: Response
  try {
    const params = new URLSearchParams({ startAt: String(startAt), maxResults: String(maxResults) })
    response = await fetch(`${API_BASE_URL}/jira/projects?${params}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${sessionId}` },
      signal
    })
  } catch (error) {
    if (signal?.aborted) throw error
    throw new JiraApiError('The Jira request could not be completed.')
  }
  if (!response.ok) throw await jiraHttpError(response)
  try {
    const value = await response.json()
    if (!isRecord(value) || !Array.isArray(value.projects) || !isRecord(value.pagination)) {
      throw new Error('invalid project page')
    }
    const pagination = value.pagination
    if (typeof pagination.startAt !== 'number' || !Number.isSafeInteger(pagination.startAt) || pagination.startAt < 0 ||
        typeof pagination.maxResults !== 'number' || !Number.isInteger(pagination.maxResults) ||
        pagination.maxResults < 1 || pagination.maxResults > 50 ||
        typeof pagination.isLast !== 'boolean') throw new Error('invalid pagination')
    const projects = value.projects.map(project => {
      if (!isRecord(project) || typeof project.id !== 'string' || !/^[0-9]{1,64}$/.test(project.id) ||
          typeof project.key !== 'string' || typeof project.name !== 'string') throw new Error('invalid project')
      return { id: project.id, key: project.key, name: project.name }
    })
    return {
      projects,
      pagination: {
        startAt: pagination.startAt,
        maxResults: pagination.maxResults,
        isLast: pagination.isLast,
        ...(typeof pagination.nextStartAt === 'number' ? { nextStartAt: pagination.nextStartAt } : {})
      }
    }
  } catch (error) {
    if (error instanceof JiraApiError) throw error
    throw new JiraApiError('Jira returned an invalid project response.', response.status)
  }
}

export async function listJiraStories(
  sessionId: string, projectId: string, nextPageToken?: string, signal?: AbortSignal
): Promise<JiraStoryPage> {
  if (!isSessionId(sessionId)) throw new JiraApiError('Reconnect to Jira. A valid session is required.', 401, 'JIRA_SESSION_INVALID')
  if (!/^[0-9]{1,64}$/.test(projectId)) throw new JiraApiError('The Jira project ID is invalid.', 400, 'JIRA_INVALID_REQUEST')
  if (nextPageToken !== undefined && (typeof nextPageToken !== 'string' || nextPageToken.length < 1 || nextPageToken.length > 1024)) {
    throw new JiraApiError('The Jira continuation token is invalid.', 400, 'JIRA_INVALID_REQUEST')
  }
  let response: Response
  try {
    response = await fetch(`${API_BASE_URL}/jira/projects/${encodeURIComponent(projectId)}/stories`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${sessionId}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(nextPageToken === undefined ? {} : { nextPageToken }),
      signal
    })
  } catch (error) {
    if (signal?.aborted) throw error
    throw new JiraApiError('The Jira request could not be completed.')
  }
  if (!response.ok) throw await jiraHttpError(response)
  try {
    const value = await response.json()
    if (!isRecord(value) || !Array.isArray(value.stories) || typeof value.isLast !== 'boolean') throw new Error('invalid story page')
    const stories = value.stories.map(story => {
      if (!isRecord(story) || typeof story.id !== 'string' || typeof story.key !== 'string' ||
          typeof story.summary !== 'string' || typeof story.status !== 'string' ||
          typeof story.issueType !== 'string' || typeof story.url !== 'string') throw new Error('invalid story')
      return { id: story.id, key: story.key, summary: story.summary, status: story.status,
        issueType: story.issueType, url: story.url }
    })
    return {
      stories,
      isLast: value.isLast,
      ...(typeof value.nextPageToken === 'string' ? { nextPageToken: value.nextPageToken } : {})
    }
  } catch (error) {
    if (error instanceof JiraApiError) throw error
    throw new JiraApiError('Jira returned an invalid story response.', response.status)
  }
}

export async function getJiraStory(
  sessionId: string, projectId: string, issueKey: string, signal?: AbortSignal
): Promise<JiraStoryDetailResponse> {
  if (!isSessionId(sessionId)) throw new JiraApiError('Reconnect to Jira. A valid session is required.', 401, 'JIRA_SESSION_INVALID')
  if (!/^[0-9]{1,64}$/.test(projectId) || !/^[A-Z][A-Z0-9_]*-[0-9]+$/.test(issueKey)) {
    throw new JiraApiError('The Jira project or issue key is invalid.', 400, 'JIRA_INVALID_REQUEST')
  }
  let response: Response
  try {
    response = await fetch(`${API_BASE_URL}/jira/projects/${encodeURIComponent(projectId)}/stories/${encodeURIComponent(issueKey)}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${sessionId}` },
      signal
    })
  } catch (error) {
    if (signal?.aborted) throw error
    throw new JiraApiError('The Jira request could not be completed.')
  }
  if (!response.ok) throw await jiraHttpError(response)
  try {
    const value = await response.json()
    if (!isRecord(value) || !isRecord(value.story) || !Array.isArray(value.missingFields)) throw new Error('invalid detail')
    const story = value.story
    for (const field of ['id', 'key', 'storyTitle', 'summary', 'acceptanceCriteria', 'description', 'additionalInfo', 'status', 'issueType', 'url']) {
      if (typeof story[field] !== 'string') throw new Error('invalid story detail')
    }
    if (!value.missingFields.every(field => typeof field === 'string')) throw new Error('invalid missing fields')
    return {
      story: story as unknown as JiraStoryDetailResponse['story'],
      missingFields: value.missingFields
    }
  } catch (error) {
    if (error instanceof JiraApiError) throw error
    throw new JiraApiError('Jira returned an invalid story detail response.', response.status)
  }
}