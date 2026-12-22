import express from 'express'
import { randomUUID } from 'node:crypto'
import { JiraClient } from '../jiraClient'
import { JiraCredentialsSchema } from '../jira/jiraSchemas'
import { InteractiveJiraClient, JiraAuthenticator, JiraProjectLister, JiraStoryClient } from '../jira/interactiveJiraClient'
import { JiraSessionStore } from '../jira/jiraSessionStore'
import { JiraError, safeJiraError } from '../jira/jiraErrors'

interface JiraSessionOptions {
  sessions?: JiraSessionStore
  createAuthenticator?: () => JiraAuthenticator
  createProjectLister?: () => JiraProjectLister
  createStoryClient?: () => JiraStoryClient
  log?: (event: { operation: string; requestId: string; status: number; outcome: string; durationMs: number }) => void
}

export function createJiraRouter(
  createClient: () => Pick<JiraClient, 'connectAndFetchStories'> = () => new JiraClient(),
  options: JiraSessionOptions = {}
): express.Router {
  const router = express.Router()
  const sessions = options.sessions ?? new JiraSessionStore()
  const createAuthenticator = options.createAuthenticator ?? (() => new InteractiveJiraClient())
  const createProjectLister = options.createProjectLister ?? (() => new InteractiveJiraClient())
  const createStoryClient = options.createStoryClient ?? (() => new InteractiveJiraClient())
  const log = options.log ?? (event => console.info(JSON.stringify({ event: 'jira', ...event })))
  let authenticating = 0

  router.use('/sessions', (_req, res, next) => {
    res.locals.jiraRequestId = randomUUID()
    res.locals.jiraStartedAt = Date.now()
    res.setHeader('Cache-Control', 'no-store')
    next()
  }, express.json({ limit: '8kb' }))

  function fail(error: unknown, res: express.Response, operation: string): void {
    const safe = safeJiraError(error)
    log({ operation, requestId: res.locals.jiraRequestId, status: safe.status,
      outcome: safe.code, durationMs: Date.now() - res.locals.jiraStartedAt })
    if (!res.destroyed && !res.headersSent) {
      if (safe.retryAfterSeconds !== undefined) res.setHeader('Retry-After', safe.retryAfterSeconds)
      res.status(safe.status).json({
        error: safe.message, code: safe.code, requestId: res.locals.jiraRequestId,
        ...(safe.retryAfterSeconds === undefined ? {} : { retryAfterSeconds: safe.retryAfterSeconds })
      })
    }
  }

  router.post('/sessions', async (req, res): Promise<void> => {
    const controller = new AbortController()
    const cancel = () => { if (!res.writableEnded) controller.abort() }
    req.once('aborted', cancel)
    res.once('close', cancel)
    let acquired = false
    try {
      const parsed = JiraCredentialsSchema.safeParse(req.body)
      if (!parsed.success) throw new JiraError('JIRA_INVALID_REQUEST', 400, 'Enter a valid Jira email and API token only.')
      if (authenticating >= 10) throw new JiraError('JIRA_SESSION_CAPACITY', 503, 'Too many Jira login requests. Retry later.')
      sessions.assertCapacity()
      authenticating++
      acquired = true
      await createAuthenticator().authenticate(parsed.data, controller.signal)
      if (controller.signal.aborted) throw new JiraError('JIRA_UNAVAILABLE', 503, 'Jira request cancelled.')
      const session = sessions.create(parsed.data)
      res.status(201).json(session)
      log({ operation: 'authenticate', requestId: res.locals.jiraRequestId, status: 201,
        outcome: 'success', durationMs: Date.now() - res.locals.jiraStartedAt })
    } catch (error) {
      fail(error, res, 'authenticate')
    } finally {
      if (acquired) authenticating--
      req.removeListener('aborted', cancel)
      res.removeListener('close', cancel)
    }
  })

  router.delete('/sessions/current', (req, res): void => {
    try {
      const match = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(req.get('Authorization') || '')
      if (!match) throw new JiraError('JIRA_SESSION_INVALID', 401, 'Reconnect to Jira. A valid session header is required.')
      sessions.revoke(match[1])
      res.sendStatus(204)
      log({ operation: 'revoke', requestId: res.locals.jiraRequestId, status: 204,
        outcome: 'success', durationMs: Date.now() - res.locals.jiraStartedAt })
    } catch (error) {
      fail(error, res, 'revoke')
    }
  })

  router.get('/projects', async (req, res): Promise<void> => {
    res.locals.jiraRequestId = randomUUID()
    res.locals.jiraStartedAt = Date.now()
    res.setHeader('Cache-Control', 'no-store')
    const controller = new AbortController()
    const cancel = () => { if (!res.writableEnded) controller.abort() }
    req.once('aborted', cancel)
    res.once('close', cancel)
    try {
      const match = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(req.get('Authorization') || '')
      if (!match) throw new JiraError('JIRA_SESSION_INVALID', 401, 'Reconnect to Jira. A valid session header is required.')
      const session = sessions.resolve(match[1])

      const startAtValue = req.query.startAt === undefined ? '0' : String(req.query.startAt)
      const maxResultsValue = req.query.maxResults === undefined ? '50' : String(req.query.maxResults)
      if (!/^(0|[1-9]\d*)$/.test(startAtValue) || !/^(?:[1-9]|[1-4]\d|50)$/.test(maxResultsValue)) {
        throw new JiraError('JIRA_INVALID_REQUEST', 400, 'Use a nonnegative startAt and maxResults between 1 and 50.')
      }
      const startAt = Number(startAtValue)
      const maxResults = Number(maxResultsValue)
      if (!Number.isSafeInteger(startAt) || startAt > 100000) {
        throw new JiraError('JIRA_INVALID_REQUEST', 400, 'Use a bounded valid startAt value.')
      }

      const result = await createProjectLister().listProjects(
        session.credentials,
        controller.signal,
        startAt,
        maxResults
      )
      if (controller.signal.aborted) throw new JiraError('JIRA_UNAVAILABLE', 503, 'Jira request cancelled.')
      res.status(200).json(result)
      log({ operation: 'listProjects', requestId: res.locals.jiraRequestId, status: 200,
        outcome: 'success', durationMs: Date.now() - res.locals.jiraStartedAt })
    } catch (error) {
      fail(error, res, 'listProjects')
    } finally {
      req.removeListener('aborted', cancel)
      res.removeListener('close', cancel)
    }
  })

  router.post('/projects/:projectId/stories', express.json({ limit: '8kb' }), async (req, res): Promise<void> => {
    res.locals.jiraRequestId = randomUUID()
    res.locals.jiraStartedAt = Date.now()
    res.setHeader('Cache-Control', 'no-store')
    const controller = new AbortController()
    const cancel = () => { if (!res.writableEnded) controller.abort() }
    req.once('aborted', cancel)
    res.once('close', cancel)
    try {
      const match = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(req.get('Authorization') || '')
      if (!match) throw new JiraError('JIRA_SESSION_INVALID', 401, 'Reconnect to Jira. A valid session header is required.')
      const session = sessions.resolve(match[1])
      if (!/^[0-9]{1,64}$/.test(req.params.projectId)) {
        throw new JiraError('JIRA_INVALID_REQUEST', 400, 'The Jira project ID is invalid.')
      }
      if (!req.body || typeof req.body !== 'object' ||
          Object.keys(req.body).some(key => key !== 'nextPageToken')) {
        throw new JiraError('JIRA_INVALID_REQUEST', 400, 'The story page request is invalid.')
      }
      const nextPageToken = req.body.nextPageToken
      if (nextPageToken !== undefined &&
          (typeof nextPageToken !== 'string' || nextPageToken.length < 1 || nextPageToken.length > 1024)) {
        throw new JiraError('JIRA_INVALID_REQUEST', 400, 'The Jira continuation token is invalid.')
      }
      const result = await createStoryClient().listStories(
        session.credentials,
        controller.signal,
        req.params.projectId,
        nextPageToken
      )
      if (controller.signal.aborted) throw new JiraError('JIRA_UNAVAILABLE', 503, 'Jira request cancelled.')
      res.status(200).json(result)
      log({ operation: 'listStories', requestId: res.locals.jiraRequestId, status: 200,
        outcome: 'success', durationMs: Date.now() - res.locals.jiraStartedAt })
    } catch (error) {
      fail(error, res, 'listStories')
    } finally {
      req.removeListener('aborted', cancel)
      res.removeListener('close', cancel)
    }
  })

  router.get('/projects/:projectId/stories/:issueKey', async (req, res): Promise<void> => {
    res.locals.jiraRequestId = randomUUID()
    res.locals.jiraStartedAt = Date.now()
    res.setHeader('Cache-Control', 'no-store')
    const controller = new AbortController()
    const cancel = () => { if (!res.writableEnded) controller.abort() }
    req.once('aborted', cancel)
    res.once('close', cancel)
    try {
      const match = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(req.get('Authorization') || '')
      if (!match) throw new JiraError('JIRA_SESSION_INVALID', 401, 'Reconnect to Jira. A valid session header is required.')
      const session = sessions.resolve(match[1])
      if (!/^[0-9]{1,64}$/.test(req.params.projectId)) {
        throw new JiraError('JIRA_INVALID_REQUEST', 400, 'The Jira project ID is invalid.')
      }
      if (!/^[A-Z][A-Z0-9_]*-[0-9]+$/.test(req.params.issueKey)) {
        throw new JiraError('JIRA_INVALID_REQUEST', 400, 'The Jira issue key is invalid.')
      }
      const result = await createStoryClient().getStory(
        session.credentials,
        controller.signal,
        req.params.projectId,
        req.params.issueKey
      )
      if (controller.signal.aborted) throw new JiraError('JIRA_UNAVAILABLE', 503, 'Jira request cancelled.')
      res.status(200).json(result)
      log({ operation: 'getStory', requestId: res.locals.jiraRequestId, status: 200,
        outcome: 'success', durationMs: Date.now() - res.locals.jiraStartedAt })
    } catch (error) {
      fail(error, res, 'getStory')
    } finally {
      req.removeListener('aborted', cancel)
      res.removeListener('close', cancel)
    }
  })

  router.use((error: Error & { status?: number }, req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (!req.path.startsWith('/sessions') && !req.path.startsWith('/projects')) return next(error)
    fail(error.status === 400 || error.status === 413
      ? new JiraError('JIRA_INVALID_REQUEST', 400, 'Invalid or oversized Jira JSON request.')
      : error, res, 'validate')
  })

  router.post('/connect', async (req: express.Request, res: express.Response): Promise<void> => {
    try {
      const jiraClient = createClient()
      const stories = await jiraClient.connectAndFetchStories()

      res.json({
        connected: true,
        stories
      })
    } catch (error) {
      console.error('JIRA connection failed')
      const message = error instanceof JiraError ? error.message : 'Failed to connect to JIRA'
      res.status(502).json({
        error: message
      })
    }
  })

  return router
}

export const jiraRouter = createJiraRouter()
