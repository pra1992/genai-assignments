import fetch from 'node-fetch'
import { Readable } from 'node:stream'
import {
  JiraAccountSchema,
  JiraCredentials,
  JiraProjectSearchSchema,
  JiraStoryIssueSchema,
  JiraStorySearchSchema,
  configuredJiraSite
} from './jiraSchemas'
import { JiraError, jiraHttpError } from './jiraErrors'

export interface JiraAuthenticator {
  authenticate(credentials: JiraCredentials, signal: AbortSignal): Promise<void>
}

export interface JiraProjectLister {
  listProjects(credentials: JiraCredentials, signal: AbortSignal, startAt: number, maxResults: number): Promise<{
    projects: Array<{ id: string; key: string; name: string }>
    pagination: { startAt: number; maxResults: number; isLast: boolean; nextStartAt?: number }
  }>
}

export interface JiraStoryClient {
  listStories(credentials: JiraCredentials, signal: AbortSignal, projectId: string, nextPageToken?: string): Promise<{
    stories: Array<{ id: string; key: string; summary: string; status: string; issueType: string; url: string }>
    isLast: boolean
    nextPageToken?: string
  }>
  getStory(credentials: JiraCredentials, signal: AbortSignal, projectId: string, issueKey: string): Promise<{
    story: { id: string; key: string; storyTitle: string; summary: string; acceptanceCriteria: string; description: string; additionalInfo: string; status: string; issueType: string; url: string }
    missingFields: string[]
  }>
}

function jiraText(value: unknown): string {
  if (typeof value === 'string') return value.slice(0, 20_000)
  if (!value || typeof value !== 'object') return ''
  const root = value as { type?: unknown; text?: unknown; content?: unknown }
  if (root.type !== 'doc' || !Array.isArray(root.content)) {
    throw new JiraError('JIRA_INVALID_RESPONSE', 502, 'Jira returned unsupported rich text.')
  }
  let nodes = 0
  let length = 0
  const pieces: string[] = []
  const walk = (node: unknown, depth: number): void => {
    if (depth > 20 || ++nodes > 5000) {
      throw new JiraError('JIRA_INVALID_RESPONSE', 502, 'Jira rich text is too complex.')
    }
    if (!node || typeof node !== 'object') return
    const item = node as { type?: unknown; text?: unknown; content?: unknown }
    if (item.type === 'text' && typeof item.text === 'string') {
      length += item.text.length
      if (length > 20_000) throw new JiraError('JIRA_INVALID_RESPONSE', 502, 'Jira text field is too large.')
      pieces.push(item.text)
    } else if (item.type === 'hardBreak') {
      pieces.push('\n')
    }
    if (Array.isArray(item.content)) {
      for (const child of item.content) walk(child, depth + 1)
    }
    if (item.type === 'paragraph') pieces.push('\n')
  }
  walk(root, 0)
  return pieces.join('').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
}

export class InteractiveJiraClient implements JiraAuthenticator, JiraProjectLister, JiraStoryClient {
  constructor(
    private readonly baseUrl: string | undefined = process.env.JIRA_BASE_URL,
    private readonly request: typeof fetch = fetch,
    private readonly timeoutMs = 10_000
  ) {}

  async authenticate(credentials: JiraCredentials, signal: AbortSignal): Promise<void> {
    const site = configuredJiraSite(this.baseUrl)
    const controller = new AbortController()
    let timedOut = false
    const cancel = () => controller.abort()
    signal.addEventListener('abort', cancel, { once: true })
    if (signal.aborted) cancel()
    const timer = setTimeout(() => {
      timedOut = true
      controller.abort()
    }, this.timeoutMs)
    try {
      if (controller.signal.aborted) throw new JiraError('JIRA_UNAVAILABLE', 503, 'Jira request cancelled.')
      const response = await this.request(`${site}/rest/api/3/myself`, {
        method: 'GET',
        headers: {
          Authorization: `Basic ${Buffer.from(`${credentials.email}:${credentials.apiToken}`).toString('base64')}`,
          Accept: 'application/json'
        },
        signal: controller.signal,
        redirect: 'error',
        size: 64 * 1024
      })
      if (!response.ok) {
        if (response.body instanceof Readable) response.body.destroy()
        throw jiraHttpError(response.status, response.headers.get('retry-after'))
      }
      let account: unknown
      try {
        account = await response.json()
      } catch {
        throw new JiraError('JIRA_INVALID_RESPONSE', 502, 'Jira returned an invalid account response.')
      }
      const parsed = JiraAccountSchema.safeParse(account)
      if (!parsed.success) throw new JiraError('JIRA_INVALID_RESPONSE', 502, 'Jira returned an invalid account response.')
      if (!parsed.data.active) throw new JiraError('JIRA_FORBIDDEN', 403, 'This Jira account is inactive.')
    } catch (error) {
      if (timedOut) throw new JiraError('JIRA_TIMEOUT', 504, 'Jira authentication timed out. Retry manually.')
      if (error instanceof JiraError) throw error
      throw new JiraError('JIRA_UNAVAILABLE', 503, 'Jira is unavailable. Retry manually later.')
    } finally {
      clearTimeout(timer)
      signal.removeEventListener('abort', cancel)
    }
  }

  async listProjects(credentials: JiraCredentials, signal: AbortSignal, startAt: number, maxResults: number) {
    const site = configuredJiraSite(this.baseUrl)
    const controller = new AbortController()
    let timedOut = false
    const cancel = () => controller.abort()
    signal.addEventListener('abort', cancel, { once: true })
    if (signal.aborted) cancel()
    const timer = setTimeout(() => {
      timedOut = true
      controller.abort()
    }, this.timeoutMs)
    try {
      if (controller.signal.aborted) throw new JiraError('JIRA_UNAVAILABLE', 503, 'Jira request cancelled.')
      const params = new URLSearchParams({
        startAt: String(startAt),
        maxResults: String(maxResults),
        orderBy: 'key',
        expand: 'description,lead'
      })
      const response = await this.request(`${site}/rest/api/3/project/search?${params}`, {
        method: 'GET',
        headers: {
          Authorization: `Basic ${Buffer.from(`${credentials.email}:${credentials.apiToken}`).toString('base64')}`,
          Accept: 'application/json'
        },
        signal: controller.signal,
        redirect: 'error',
        size: 128 * 1024
      })
      if (!response.ok) {
        if (response.body instanceof Readable) response.body.destroy()
        throw jiraHttpError(response.status, response.headers.get('retry-after'))
      }
      let body: unknown
      try {
        body = await response.json()
      } catch {
        throw new JiraError('JIRA_INVALID_RESPONSE', 502, 'Jira returned an invalid project response.')
      }
      const parsed = JiraProjectSearchSchema.safeParse(body)
      if (!parsed.success) throw new JiraError('JIRA_INVALID_RESPONSE', 502, 'Jira returned an invalid project response.')
      const data = parsed.data
      if (data.startAt !== startAt || data.maxResults !== maxResults ||
          (data.isLast && data.values.length > 0 && data.startAt + data.values.length < data.total)) {
        throw new JiraError('JIRA_INVALID_RESPONSE', 502, 'Jira returned an inconsistent project page.')
      }
      const projects = data.values.map(project => ({ id: project.id, key: project.key, name: project.name }))
      const nextStartAt = data.isLast ? undefined : startAt + data.values.length
      if (!data.isLast && data.values.length === 0) {
        throw new JiraError('JIRA_INVALID_RESPONSE', 502, 'Jira returned an empty non-final project page.')
      }
      return {
        projects,
        pagination: {
          startAt,
          maxResults,
          isLast: data.isLast,
          ...(nextStartAt === undefined ? {} : { nextStartAt })
        }
      }
    } catch (error) {
      if (timedOut) throw new JiraError('JIRA_TIMEOUT', 504, 'Jira project request timed out. Retry manually.')
      if (error instanceof JiraError) throw error
      throw new JiraError('JIRA_UNAVAILABLE', 503, 'Jira is unavailable. Retry manually later.')
    } finally {
      clearTimeout(timer)
      signal.removeEventListener('abort', cancel)
    }
  }

  async listStories(credentials: JiraCredentials, signal: AbortSignal, projectId: string, nextPageToken?: string) {
    const site = configuredJiraSite(this.baseUrl)
    const controller = new AbortController()
    let timedOut = false
    const cancel = () => controller.abort()
    signal.addEventListener('abort', cancel, { once: true })
    if (signal.aborted) cancel()
    const timer = setTimeout(() => {
      timedOut = true
      controller.abort()
    }, this.timeoutMs)
    try {
      if (controller.signal.aborted) throw new JiraError('JIRA_UNAVAILABLE', 503, 'Jira request cancelled.')

      const projectResponse = await this.request(`${site}/rest/api/3/project/${encodeURIComponent(projectId)}`, {
        method: 'GET',
        headers: { Authorization: `Basic ${Buffer.from(`${credentials.email}:${credentials.apiToken}`).toString('base64')}`, Accept: 'application/json' },
        signal: controller.signal,
        redirect: 'error',
        size: 64 * 1024
      })
      if (!projectResponse.ok) {
        if (projectResponse.body instanceof Readable) projectResponse.body.destroy()
        throw jiraHttpError(projectResponse.status, projectResponse.headers.get('retry-after'))
      }
      let projectBody: unknown
      try {
        projectBody = await projectResponse.json()
      } catch {
        throw new JiraError('JIRA_INVALID_RESPONSE', 502, 'Jira returned an invalid project response.')
      }
      if (!projectBody || typeof projectBody !== 'object' || !('id' in projectBody) ||
          String((projectBody as { id: unknown }).id) !== projectId) {
        throw new JiraError('JIRA_INVALID_RESPONSE', 502, 'Jira returned an invalid project response.')
      }

      const storyNames = (process.env.JIRA_STORY_ISSUE_TYPE_IDS || 'Story')
        .split(',').map(value => value.trim()).filter(Boolean).slice(0, 20)
      if (storyNames.length === 0) {
        throw new JiraError('JIRA_CONFIGURATION_ERROR', 502, 'Configure at least one Jira story issue type.')
      }
      const escapedNames = storyNames.map(value => `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\\"')}"`).join(',')
      const body: Record<string, unknown> = {
        jql: `project = ${projectId} AND issuetype in (${escapedNames}) ORDER BY created DESC`,
        fields: ['summary', 'status', 'issuetype', 'project'],
        maxResults: 50
      }
      if (nextPageToken) body.nextPageToken = nextPageToken

      const response = await this.request(`${site}/rest/api/3/search/jql`, {
        method: 'POST',
        headers: {
          Authorization: `Basic ${Buffer.from(`${credentials.email}:${credentials.apiToken}`).toString('base64')}`,
          Accept: 'application/json',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(body),
        signal: controller.signal,
        redirect: 'error',
        size: 256 * 1024
      })
      if (!response.ok) {
        if (response.body instanceof Readable) response.body.destroy()
        throw jiraHttpError(response.status, response.headers.get('retry-after'))
      }
      let searchBody: unknown
      try {
        searchBody = await response.json()
      } catch {
        throw new JiraError('JIRA_INVALID_RESPONSE', 502, 'Jira returned an invalid story response.')
      }
      const parsed = JiraStorySearchSchema.safeParse(searchBody)
      if (!parsed.success) throw new JiraError('JIRA_INVALID_RESPONSE', 502, 'Jira returned an invalid story response.')
      const isLast = parsed.data.isLast ?? !parsed.data.nextPageToken
      if (!isLast && !parsed.data.nextPageToken) {
        throw new JiraError('JIRA_INVALID_RESPONSE', 502, 'Jira returned an invalid story pagination response.')
      }
      if (!isLast && parsed.data.issues.length === 0) {
        throw new JiraError('JIRA_INVALID_RESPONSE', 502, 'Jira returned an empty non-final story page.')
      }
      const stories = parsed.data.issues.map(issue => {
        const issueProject = issue.fields.project
        if (issueProject?.id && issueProject.id !== projectId) {
          throw new JiraError('JIRA_FORBIDDEN', 403, 'The selected issue does not belong to this project.')
        }
        const summary = jiraText(issue.fields.summary)
        const status = issue.fields.status?.name || 'Unknown'
        const issueType = issue.fields.issuetype?.name || 'Story'
        return {
          id: issue.id,
          key: issue.key,
          summary,
          status,
          issueType,
          url: `${site}/browse/${encodeURIComponent(issue.key)}`
        }
      })
      return {
        stories,
        isLast,
        ...(parsed.data.nextPageToken ? { nextPageToken: parsed.data.nextPageToken } : {})
      }
    } catch (error) {
      if (timedOut) throw new JiraError('JIRA_TIMEOUT', 504, 'Jira story request timed out. Retry manually.')
      if (error instanceof JiraError) throw error
      throw new JiraError('JIRA_UNAVAILABLE', 503, 'Jira is unavailable. Retry manually later.')
    } finally {
      clearTimeout(timer)
      signal.removeEventListener('abort', cancel)
    }
  }

  async getStory(credentials: JiraCredentials, signal: AbortSignal, projectId: string, issueKey: string) {
    const site = configuredJiraSite(this.baseUrl)
    const controller = new AbortController()
    let timedOut = false
    const cancel = () => controller.abort()
    signal.addEventListener('abort', cancel, { once: true })
    if (signal.aborted) cancel()
    const timer = setTimeout(() => {
      timedOut = true
      controller.abort()
    }, this.timeoutMs)
    try {
      if (controller.signal.aborted) throw new JiraError('JIRA_UNAVAILABLE', 503, 'Jira request cancelled.')
      const acceptanceField = process.env.JIRA_ACCEPTANCE_CRITERIA_FIELD_ID?.trim()
      const additionalField = process.env.JIRA_ADDITIONAL_INFO_FIELD_ID?.trim()
      const fields = ['summary', 'description', 'status', 'issuetype', 'project',
        ...(acceptanceField ? [acceptanceField] : []),
        ...(additionalField ? [additionalField] : [])]
      const response = await this.request(
        `${site}/rest/api/3/issue/${encodeURIComponent(issueKey)}?fields=${encodeURIComponent(fields.join(','))}`,
        {
          method: 'GET',
          headers: { Authorization: `Basic ${Buffer.from(`${credentials.email}:${credentials.apiToken}`).toString('base64')}`, Accept: 'application/json' },
          signal: controller.signal,
          redirect: 'error',
          size: 256 * 1024
        }
      )
      if (!response.ok) {
        if (response.body instanceof Readable) response.body.destroy()
        throw jiraHttpError(response.status, response.headers.get('retry-after'))
      }
      let body: unknown
      try {
        body = await response.json()
      } catch {
        throw new JiraError('JIRA_INVALID_RESPONSE', 502, 'Jira returned an invalid issue response.')
      }
      const parsed = JiraStoryIssueSchema.safeParse(body)
      if (!parsed.success) throw new JiraError('JIRA_INVALID_RESPONSE', 502, 'Jira returned an invalid issue response.')
      const issue = parsed.data
      if (issue.fields.project?.id && issue.fields.project.id !== projectId) {
        throw new JiraError('JIRA_FORBIDDEN', 403, 'The selected issue does not belong to this project.')
      }
      const summary = jiraText(issue.fields.summary)
      const fieldsBody = issue.fields as unknown as Record<string, unknown>
      const acceptanceCriteria = acceptanceField ? jiraText(fieldsBody[acceptanceField]) : ''
      const additionalInfo = additionalField ? jiraText(fieldsBody[additionalField]) : ''
      const description = jiraText(issue.fields.description)
      const missingFields: string[] = []
      if (!summary) missingFields.push('Story Title')
      if (!summary) missingFields.push('Summary')
      if (!acceptanceCriteria) missingFields.push('Acceptance Criteria')
      return {
        story: {
          id: issue.id,
          key: issue.key,
          storyTitle: summary,
          summary,
          acceptanceCriteria,
          description,
          additionalInfo,
          status: issue.fields.status?.name || 'Unknown',
          issueType: issue.fields.issuetype?.name || 'Story',
          url: `${site}/browse/${encodeURIComponent(issue.key)}`
        },
        missingFields
      }
    } catch (error) {
      if (timedOut) throw new JiraError('JIRA_TIMEOUT', 504, 'Jira story detail request timed out. Retry manually.')
      if (error instanceof JiraError) throw error
      throw new JiraError('JIRA_UNAVAILABLE', 503, 'Jira is unavailable. Retry manually later.')
    } finally {
      clearTimeout(timer)
      signal.removeEventListener('abort', cancel)
    }
  }
}
