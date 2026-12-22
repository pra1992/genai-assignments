export type JiraErrorCode =
  | 'JIRA_INVALID_REQUEST' | 'JIRA_AUTH_FAILED' | 'JIRA_SESSION_INVALID'
  | 'JIRA_SESSION_EXPIRED' | 'JIRA_FORBIDDEN' | 'JIRA_RATE_LIMITED'
  | 'JIRA_CONFIGURATION_ERROR' | 'JIRA_INVALID_RESPONSE' | 'JIRA_UNAVAILABLE'
  | 'JIRA_SESSION_CAPACITY' | 'JIRA_TIMEOUT' | 'JIRA_NOT_FOUND'
  | 'JIRA_INTERNAL_ERROR'

export class JiraError extends Error {
  constructor(
    readonly code: JiraErrorCode,
    readonly status: number,
    message: string,
    readonly retryAfterSeconds?: number
  ) {
    super(message)
    this.name = 'JiraError'
  }
}

export function jiraHttpError(status: number, retryAfter: string | null): JiraError {
  if (status === 401) return new JiraError('JIRA_AUTH_FAILED', 401, 'Jira authentication failed. Check your email and API token.')
  if (status === 403) return new JiraError('JIRA_FORBIDDEN', 403, 'This Jira account does not have access.')
  if (status === 404) return new JiraError('JIRA_NOT_FOUND', 404, 'The Jira resource was not found.')
  if (status === 429) {
    const seconds = retryAfter && /^\d+$/.test(retryAfter) ? Number(retryAfter) : undefined
    return new JiraError('JIRA_RATE_LIMITED', 429, 'Jira is rate-limited. Retry manually later.',
      seconds !== undefined && Number.isFinite(seconds) ? Math.min(seconds, 300) : undefined)
  }
  return new JiraError('JIRA_UNAVAILABLE', 503, 'Jira is unavailable. Retry manually later.')
}

export function safeJiraError(error: unknown): JiraError {
  return error instanceof JiraError
    ? error
    : new JiraError('JIRA_INTERNAL_ERROR', 500, 'The Jira request could not be completed.')
}
