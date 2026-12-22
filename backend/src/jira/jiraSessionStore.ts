import { randomBytes } from 'node:crypto'
import { JiraCredentials } from './jiraSchemas'
import { JiraError } from './jiraErrors'

interface JiraSession {
  credentials: JiraCredentials
  expiresAt: number
  controller: AbortController
}

export class JiraSessionStore {
  private readonly sessions = new Map<string, JiraSession>()
  private readonly cleanupTimer: ReturnType<typeof setInterval>

  constructor(
    private readonly now: () => number = Date.now,
    private readonly ttlMs = 30 * 60 * 1000,
    private readonly capacity = 100
  ) {
    this.cleanupTimer = setInterval(() => this.removeExpired(), 60_000)
    this.cleanupTimer.unref()
  }

  assertCapacity(): void {
    this.removeExpired()
    if (this.sessions.size >= this.capacity) {
      throw new JiraError('JIRA_SESSION_CAPACITY', 503, 'Jira session capacity reached. Retry later.')
    }
  }

  create(credentials: JiraCredentials): { sessionId: string; expiresAt: string } {
    this.assertCapacity()
    const sessionId = randomBytes(32).toString('base64url')
    const expiresAt = this.now() + this.ttlMs
    this.sessions.set(sessionId, { credentials: { ...credentials }, expiresAt, controller: new AbortController() })
    return { sessionId, expiresAt: new Date(expiresAt).toISOString() }
  }

  resolve(sessionId: string): { credentials: JiraCredentials; signal: AbortSignal } {
    const session = this.sessions.get(sessionId)
    if (!session) throw new JiraError('JIRA_SESSION_INVALID', 401, 'Reconnect to Jira. The session is invalid.')
    if (session.expiresAt <= this.now()) {
      this.drop(sessionId, session)
      throw new JiraError('JIRA_SESSION_EXPIRED', 401, 'Reconnect to Jira. The session has expired.')
    }
    return { credentials: { ...session.credentials }, signal: session.controller.signal }
  }

  revoke(sessionId: string): void {
    this.resolve(sessionId)
    const session = this.sessions.get(sessionId)
    if (session) this.drop(sessionId, session)
  }

  dispose(): void {
    clearInterval(this.cleanupTimer)
    for (const [id, session] of this.sessions) this.drop(id, session)
  }

  private removeExpired(): void {
    for (const [id, session] of this.sessions) {
      if (session.expiresAt <= this.now()) this.drop(id, session)
    }
  }

  private drop(id: string, session: JiraSession): void {
    this.sessions.delete(id)
    session.controller.abort()
  }
}
