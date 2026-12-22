import { Fragment, useEffect, useRef, useState } from 'react'
import {
  createJiraSession,
  revokeJiraSession,
  listJiraProjects,
  listJiraStories,
  getJiraStory,
  generateTests,
  GenerationApiError,
  JiraApiError
} from './api'
import {
  GenerationProgress,
  GenerateRequest,
  GenerateResponse,
  JiraProject,
  JiraSession,
  JiraStorySummary,
  TestCase
} from './types'

interface DisplayError {
  message: string
  requestId?: string
  retryAfterSeconds?: number
}

function providerName(provider: unknown): string | undefined {
  switch (provider) {
    case 'groq': return 'Groq'
    case 'openai': return 'OpenAI'
    case 'anthropic': return 'Anthropic'
    default: return undefined
  }
}

function fallbackExplanation(reason: unknown): string | undefined {
  switch (reason) {
    case 'rate_limit': return 'the service was busy'
    case 'unavailable': return 'the service was unavailable'
    case 'timeout': return 'the service timed out'
    case 'context_limit': return 'the request exceeded a model size limit'
    case 'invalid_output': return 'the response could not be validated'
    case 'provider_configuration': return 'the provider configuration was unavailable'
    default: return undefined
  }
}

function progressMessage(progress: GenerationProgress): string {
  const provider = providerName(progress.provider)
  if (progress.type === 'selected') return `${provider} (${progress.model}) selected for a ${progress.complexity} task.`
  if (progress.type === 'retrying') {
    return `Retrying ${provider} (${progress.model}) because ${fallbackExplanation(progress.reason)}.`
  }
  const previous = providerName(progress.previousProvider)
  const cause = progress.reason === 'rate_limit'
    ? `${previous} rate-limited`
    : `${previous}: ${fallbackExplanation(progress.reason)}`
  return `${cause}; switching to ${provider} (${progress.model}) for a ${progress.complexity} task.`
}

function App() {
  const [formData, setFormData] = useState<GenerateRequest>({
    storyTitle: '',
    summary: '',
    acceptanceCriteria: '',
    description: '',
    additionalInfo: ''
  })
  const [results, setResults] = useState<GenerateResponse | null>(null)
  const [isLoading, setIsLoading] = useState<boolean>(false)
  const [progress, setProgress] = useState<GenerationProgress[]>([])
  const [error, setError] = useState<DisplayError | null>(null)
  const [showRequiredErrors, setShowRequiredErrors] = useState(false)
  const [jiraDialogOpen, setJiraDialogOpen] = useState(false)
  const [jiraEmail, setJiraEmail] = useState('')
  const [jiraApiToken, setJiraApiToken] = useState('')
  const [jiraSession, setJiraSession] = useState<JiraSession | null>(null)
  const [jiraStatus, setJiraStatus] = useState<'idle' | 'connecting' | 'connected' | 'error'>('idle')
  const [jiraProjects, setJiraProjects] = useState<JiraProject[]>([])
  const [selectedJiraProjectId, setSelectedJiraProjectId] = useState('')
  const [jiraStories, setJiraStories] = useState<JiraStorySummary[]>([])
  const [selectedJiraIssueKey, setSelectedJiraIssueKey] = useState('')
  const [jiraNextPageToken, setJiraNextPageToken] = useState<string | undefined>()
  const [jiraMissingFields, setJiraMissingFields] = useState<string[]>([])
  const [expandedTestCases, setExpandedTestCases] = useState<Set<string>>(new Set())
  const activeGeneration = useRef<AbortController | null>(null)
  const activeJiraSession = useRef<JiraSession | null>(null)

  useEffect(() => () => {
    const active = activeGeneration.current
    activeGeneration.current = null
    active?.abort()
    const jira = activeJiraSession.current
    activeJiraSession.current = null
    if (jira) void revokeJiraSession(jira.sessionId).catch(() => undefined)
  }, [])

  const toggleTestCaseExpansion = (testCaseId: string) => {
    const newExpanded = new Set(expandedTestCases)
    if (newExpanded.has(testCaseId)) {
      newExpanded.delete(testCaseId)
    } else {
      newExpanded.add(testCaseId)
    }
    setExpandedTestCases(newExpanded)
  }

  const handleInputChange = (field: keyof GenerateRequest, value: string) => {
    setFormData(prev => ({ ...prev, [field]: value }))
  }

  const handleReset = () => {
    const active = activeGeneration.current
    activeGeneration.current = null
    active?.abort()
    const jira = activeJiraSession.current
    activeJiraSession.current = null
    setJiraSession(null)
    if (jira) void revokeJiraSession(jira.sessionId).catch(() => undefined)
    setFormData({
      storyTitle: '',
      summary: '',
      acceptanceCriteria: '',
      description: '',
      additionalInfo: ''
    })
    setResults(null)
    setProgress([])
    setError(null)
    setShowRequiredErrors(false)
    setJiraDialogOpen(false)
    setJiraEmail('')
    setJiraApiToken('')
    setJiraStatus('idle')
    setJiraProjects([])
    setSelectedJiraProjectId('')
    setJiraStories([])
    setSelectedJiraIssueKey('')
    setJiraNextPageToken(undefined)
    setJiraMissingFields([])
    setExpandedTestCases(new Set())
    setIsLoading(false)
  }

  const handleConnectJira = () => {
    if (jiraSession) {
      const session = jiraSession
      activeJiraSession.current = null
      setJiraSession(null)
      setJiraStatus('idle')
      setJiraProjects([])
      setSelectedJiraProjectId('')
      setJiraStories([])
      setSelectedJiraIssueKey('')
      setJiraNextPageToken(undefined)
      setJiraMissingFields([])
      void revokeJiraSession(session.sessionId).catch(() => {
        setError({ message: 'Jira disconnected, but session revocation could not be confirmed.' })
      })
      return
    }
    setJiraDialogOpen(true)
  }

  const handleJiraSubmit = async (event: React.FormEvent) => {
    event.preventDefault()
    const email = jiraEmail.trim()
    const apiToken = jiraApiToken.trim()
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !apiToken) {
      setJiraStatus('error')
      setError({ message: 'Enter a valid Jira email and API token.' })
      return
    }
    setJiraStatus('connecting')
    setError(null)
    try {
      const session = await createJiraSession(email, apiToken)
      setJiraApiToken('')
      setJiraDialogOpen(false)
      setJiraSession(session)
      activeJiraSession.current = session
      const projects = await listJiraProjects(session.sessionId)
      setJiraProjects(projects.projects)
      setJiraStatus('connected')
    } catch (err) {
      setJiraStatus('error')
      setJiraApiToken('')
      setError({
        message: err instanceof JiraApiError
          ? err.message
          : 'Failed to connect to JIRA',
        requestId: err instanceof JiraApiError ? err.requestId : undefined,
        retryAfterSeconds: err instanceof JiraApiError ? err.retryAfterSeconds : undefined
      })
    }
  }

  const handleJiraProjectChange = async (projectId: string) => {
    setSelectedJiraProjectId(projectId)
    setJiraStories([])
    setSelectedJiraIssueKey('')
    setJiraNextPageToken(undefined)
    setJiraMissingFields([])
    if (!jiraSession || !projectId) return
    try {
      const page = await listJiraStories(jiraSession.sessionId, projectId)
      setJiraStories(page.stories)
      setJiraNextPageToken(page.isLast ? undefined : page.nextPageToken)
    } catch (err) {
      setJiraStatus('error')
      setError({
        message: err instanceof JiraApiError ? err.message : 'Failed to load JIRA stories.',
        requestId: err instanceof JiraApiError ? err.requestId : undefined,
        retryAfterSeconds: err instanceof JiraApiError ? err.retryAfterSeconds : undefined
      })
    }
  }

  const handleLoadMoreJiraStories = async () => {
    if (!jiraSession || !selectedJiraProjectId || !jiraNextPageToken) return
    try {
      const page = await listJiraStories(jiraSession.sessionId, selectedJiraProjectId, jiraNextPageToken)
      setJiraStories(previous => [...previous, ...page.stories])
      setJiraNextPageToken(page.isLast ? undefined : page.nextPageToken)
    } catch (err) {
      setJiraStatus('error')
      setError({
        message: err instanceof JiraApiError ? err.message : 'Failed to load more JIRA stories.',
        requestId: err instanceof JiraApiError ? err.requestId : undefined
      })
    }
  }

  const handleJiraStoryChange = async (issueKey: string) => {
    setSelectedJiraIssueKey(issueKey)
    setJiraMissingFields([])
    if (!jiraSession || !selectedJiraProjectId || !issueKey) return
    try {
      const detail = await getJiraStory(jiraSession.sessionId, selectedJiraProjectId, issueKey)
      setFormData({
        storyTitle: detail.story.storyTitle,
        summary: detail.story.summary,
        acceptanceCriteria: detail.story.acceptanceCriteria,
        description: detail.story.description,
        additionalInfo: detail.story.additionalInfo
      })
      setJiraMissingFields(detail.missingFields)
      setShowRequiredErrors(detail.missingFields.length > 0)
    } catch (err) {
      setJiraStatus('error')
      setError({
        message: err instanceof JiraApiError ? err.message : 'Failed to load the selected JIRA story.',
        requestId: err instanceof JiraApiError ? err.requestId : undefined
      })
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (activeGeneration.current) return

    if (!formData.storyTitle.trim() || !formData.summary.trim() || !formData.acceptanceCriteria.trim()) {
      setShowRequiredErrors(true)
      setError({ message: 'Story Title, Summary, and Acceptance Criteria are required' })
      return
    }

    setShowRequiredErrors(false)
    const controller = new AbortController()
    activeGeneration.current = controller
    setIsLoading(true)
    setError(null)
    setResults(null)
    setProgress([])
    setExpandedTestCases(new Set())

    try {
      const response = await generateTests(formData, controller.signal, event => {
        if (activeGeneration.current === controller && !controller.signal.aborted) {
          setProgress(previous => [...previous, event])
        }
      })
      if (activeGeneration.current === controller) setResults(response)
    } catch (err) {
      if (activeGeneration.current === controller && !controller.signal.aborted) {
        setError(err instanceof GenerationApiError
          ? {
              message: err.message,
              requestId: err.requestId,
              retryAfterSeconds: err.code === 'RATE_LIMITED' ? err.retryAfterSeconds : undefined
            }
          : { message: 'Generation failed. Please try again later.' })
      }
    } finally {
      if (activeGeneration.current === controller) {
        activeGeneration.current = null
        setIsLoading(false)
      }
    }
  }

  const hasRouting = results !== null && results.routing !== undefined
  const routing = results?.routing && typeof results.routing === 'object' && !Array.isArray(results.routing)
    ? results.routing : undefined
  const provider = providerName(routing?.provider)
  const model = hasRouting ? routing?.model : results?.model
  const safeModel = typeof model === 'string' && model.trim() ? model.slice(0, 200) : undefined
  const fallbackReason = fallbackExplanation(routing?.fallbackReason)
  const tokens = results && Number.isSafeInteger(results.promptTokens) && results.promptTokens >= 0 &&
    Number.isSafeInteger(results.completionTokens) && results.completionTokens >= 0 &&
    Number.isSafeInteger(results.promptTokens + results.completionTokens)
    ? results.promptTokens + results.completionTokens : undefined

  return (
    <div>
      <style>{`
        * {
          box-sizing: border-box;
          margin: 0;
          padding: 0;
        }

        :root {
          --bg: #f4f7f3;
          --surface: #ffffff;
          --border: #e3e8e0;
          --text: #1f2a24;
          --muted: #6b7a72;
          --brand: #00c853;
          --brand-dark: #009624;
          --brand-darker: #00791d;
          --brand-soft: #e6f7ec;
        }

        body {
          font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', 'Roboto', sans-serif;
          color: var(--text);
          line-height: 1.6;
          min-height: 100vh;
          background:
            radial-gradient(900px 500px at 8% -8%, rgba(0,200,83,0.14), transparent 55%),
            radial-gradient(700px 400px at 100% 0%, rgba(0,200,83,0.08), transparent 50%),
            var(--bg);
          background-attachment: fixed;
        }

        @keyframes fadeUp {
          from { opacity: 0; transform: translateY(14px); }
          to { opacity: 1; transform: translateY(0); }
        }

        @keyframes floatGlow {
          0%, 100% { transform: translateY(0); }
          50% { transform: translateY(-6px); }
        }

        @keyframes spin { to { transform: rotate(360deg); } }

        .container {
          max-width: 95%;
          width: 100%;
          margin: 0 auto;
          padding: 24px;
          min-height: 100vh;
        }

        @media (min-width: 768px) { .container { max-width: 92%; padding: 36px; } }
        @media (min-width: 1024px) { .container { max-width: 90%; padding: 44px; } }
        @media (min-width: 1600px) { .container { max-width: 1600px; padding: 52px; } }

        .header {
          position: relative;
          text-align: center;
          margin-bottom: 40px;
          animation: fadeUp 0.6s ease both;
        }

        .header-actions {
          position: absolute;
          right: 0;
          top: 118px;
          display: flex;
          justify-content: flex-end;
          gap: 10px;
        }

        .jira-btn {
          border: 1px solid rgba(0,200,83,0.35);
          background: linear-gradient(120deg, var(--brand), var(--brand-dark));
          color: #fff;
          border-radius: 10px;
          padding: 8px 14px;
          font-size: 13px;
          font-weight: 700;
          cursor: pointer;
          transition: transform 0.15s ease, box-shadow 0.2s ease, border-color 0.2s ease;
          box-shadow: 0 8px 18px rgba(0,200,83,0.18);
        }

        .jira-btn:hover {
          transform: translateY(-1px);
          box-shadow: 0 10px 20px rgba(0,200,83,0.25);
        }

        .jira-panel {
          background: var(--surface);
          border: 1px solid var(--border);
          border-radius: 18px;
          padding: 20px;
          box-shadow: 0 10px 30px rgba(31,42,36,0.06);
          margin-bottom: 20px;
          animation: fadeUp 0.5s ease both;
        }

        .jira-panel-header {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 12px;
          margin-bottom: 18px;
        }

        .jira-dialog-backdrop {
          position: fixed;
          inset: 0;
          z-index: 50;
          display: grid;
          place-items: center;
          padding: 20px;
          background: rgba(31,42,36,0.38);
          backdrop-filter: blur(4px);
        }

        .jira-dialog {
          width: min(440px, 100%);
          background: var(--surface);
          border: 1px solid var(--border);
          border-radius: 18px;
          padding: 20px;
          box-shadow: 0 20px 60px rgba(31,42,36,0.24);
        }

        .dialog-close {
          width: 34px;
          height: 34px;
          border: 1px solid var(--border);
          border-radius: 50%;
          background: #fff;
          color: var(--muted);
          cursor: pointer;
          font-size: 22px;
          line-height: 1;
        }

        .jira-select-grid {
          display: grid;
          gap: 12px;
        }

        .jira-missing-fields {
          border: 1px solid #e5b94a;
          background: #fff8df;
          color: #725800;
          border-radius: 10px;
          padding: 10px 12px;
          font-size: 13px;
        }

        .jira-panel-title {
          font-size: 1.1rem;
          font-weight: 700;
          color: var(--text);
        }

        .jira-list {
          display: grid;
          gap: 12px;
        }

        .jira-card {
          background: #f8faf5;
          border: 1px solid var(--border);
          border-radius: 12px;
          padding: 14px 16px;
        }

        .jira-card-header {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 8px;
          margin-bottom: 8px;
        }

        .jira-key {
          font-weight: 700;
          color: var(--brand-darker);
        }

        .jira-summary {
          color: var(--text);
          font-size: 14px;
          margin-bottom: 8px;
        }

        .jira-meta {
          display: flex;
          flex-wrap: wrap;
          gap: 8px;
          font-size: 12px;
        }

        .jira-status {
          background: var(--brand-soft);
          color: var(--brand-darker);
          border: 1px solid rgba(0,200,83,0.3);
          border-radius: 999px;
          padding: 4px 10px;
          font-weight: 600;
        }

        .jira-type {
          background: #eef3ff;
          color: #3558a0;
          border: 1px solid #cfe0ff;
          border-radius: 999px;
          padding: 4px 10px;
          font-weight: 600;
        }

        .reset-btn {
          border: 1px solid rgba(0,200,83,0.35);
          background: rgba(255,255,255,0.85);
          color: var(--brand-darker);
          border-radius: 10px;
          padding: 8px 14px;
          font-size: 13px;
          font-weight: 700;
          cursor: pointer;
          transition: transform 0.15s ease, box-shadow 0.2s ease, border-color 0.2s ease;
          box-shadow: 0 8px 18px rgba(0,200,83,0.12);
        }

        .reset-btn:hover:not(:disabled) {
          transform: translateY(-1px);
          box-shadow: 0 10px 20px rgba(0,200,83,0.18);
          border-color: rgba(0,200,83,0.55);
        }

        .reset-btn:disabled {
          opacity: 0.6;
          cursor: not-allowed;
        }

        @media (max-width: 767px) {
          .header-actions {
            position: static;
            display: flex;
            justify-content: center;
            margin-top: 14px;
            flex-wrap: wrap;
          }
        }

        .badge-pill {
          display: inline-flex;
          align-items: center;
          gap: 8px;
          padding: 6px 14px;
          border-radius: 999px;
          background: var(--brand-soft);
          border: 1px solid rgba(0,200,83,0.35);
          color: var(--brand-darker);
          font-size: 13px;
          font-weight: 600;
          margin-bottom: 18px;
        }

        .badge-dot {
          width: 8px; height: 8px; border-radius: 50%;
          background: var(--brand);
          box-shadow: 0 0 12px var(--brand);
          animation: floatGlow 2.4s ease-in-out infinite;
        }

        .title {
          font-size: clamp(2.1rem, 5vw, 3.2rem);
          font-weight: 800;
          letter-spacing: -0.02em;
          color: var(--text);
          margin-bottom: 12px;
        }
        .title .accent { color: var(--brand-dark); }

        .subtitle {
          color: var(--muted);
          font-size: 1.05rem;
          max-width: 560px;
          margin: 0 auto;
        }

        /* Side-by-side workspace — always two columns on desktop */
        .workspace {
          display: grid;
          grid-template-columns: 1fr;
          gap: 26px;
          align-items: start;
        }
        @media (min-width: 1024px) {
          .workspace {
            grid-template-columns: minmax(440px, 520px) 1fr;
          }
        }
        @media (min-width: 1600px) {
          .workspace {
            grid-template-columns: minmax(520px, 600px) 1fr;
          }
        }

        .form-container {
          background: var(--surface);
          border: 1px solid var(--border);
          border-radius: 18px;
          padding: 24px;
          box-shadow: 0 10px 30px rgba(31,42,36,0.06);
          animation: fadeUp 0.6s ease 0.08s both;
        }
        @media (min-width: 1024px) {
          .form-container {
            position: sticky;
            top: 24px;
          }
        }

        .form-group { margin-bottom: 16px; }
        .form-group:last-of-type { margin-bottom: 0; }

        .form-label {
          display: block;
          font-weight: 600;
          margin-bottom: 8px;
          color: var(--text);
          font-size: 14px;
        }
        .form-label .req { color: var(--brand-dark); margin-left: 3px; }

        .form-input, .form-textarea {
          width: 100%;
          padding: 12px 14px;
          border: 1px solid var(--border);
          border-radius: 11px;
          font-size: 14px;
          color: var(--text);
          background: #fbfdfa;
          transition: border-color 0.2s, box-shadow 0.2s, background 0.2s;
          font-family: inherit;
        }

        .form-input::placeholder, .form-textarea::placeholder { color: #9aa89f; }

        .form-input:focus, .form-textarea:focus {
          outline: none;
          border-color: var(--brand);
          background: #fff;
          box-shadow: 0 0 0 4px rgba(0,200,83,0.18);
        }

        .form-textarea { resize: none; min-height: 96px; }
        .form-textarea.tall { min-height: 120px; }

        .submit-btn {
          margin-top: 20px;
          width: 100%;
          background: linear-gradient(120deg, var(--brand), var(--brand-dark));
          color: #fff;
          border: none;
          padding: 13px 28px;
          border-radius: 12px;
          font-size: 15px;
          font-weight: 700;
          letter-spacing: 0.02em;
          cursor: pointer;
          transition: transform 0.15s ease, box-shadow 0.25s ease, filter 0.2s;
          box-shadow: 0 8px 22px rgba(0,200,83,0.35);
          display: inline-flex;
          align-items: center;
          justify-content: center;
          gap: 10px;
        }

        .submit-btn:hover:not(:disabled) {
          transform: translateY(-2px);
          box-shadow: 0 14px 30px rgba(0,200,83,0.45);
          filter: brightness(1.03);
        }
        .submit-btn:active:not(:disabled) { transform: translateY(0); }

        .submit-btn:disabled {
          cursor: not-allowed;
          background: #c6d4bb;
          box-shadow: none;
        }

        .btn-spinner {
          width: 16px; height: 16px;
          border: 2px solid rgba(255,255,255,0.5);
          border-top-color: #fff;
          border-radius: 50%;
          animation: spin 0.7s linear infinite;
        }

        .output-col { min-width: 0; }

        .error-banner {
          background: #fdeceb;
          border: 1px solid #f5c2be;
          color: #b3261e;
          padding: 14px 18px;
          border-radius: 12px;
          margin-bottom: 20px;
          display: flex;
          align-items: center;
          gap: 10px;
          animation: fadeUp 0.3s ease both;
        }

        .form-hint { color: var(--muted); font-size: 13px; margin: 4px 0 16px; }
        .routing-status {
          background: var(--brand-soft);
          border: 1px solid rgba(0, 150, 36, 0.3);
          color: #165f30;
          padding: 12px 14px;
          border-radius: 12px;
          margin-bottom: 16px;
          overflow-wrap: anywhere;
        }
        .routing-status ol { padding-left: 20px; margin-top: 8px; }

        .placeholder-card {
          background:
            radial-gradient(400px 200px at 50% 0%, rgba(0,200,83,0.08), transparent 70%),
            var(--surface);
          border: 1px dashed rgba(0,200,83,0.45);
          border-radius: 18px;
          padding: 72px 34px;
          text-align: center;
          color: var(--muted);
          min-height: 420px;
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          animation: fadeUp 0.5s ease both;
        }
        .placeholder-icon {
          width: 76px;
          height: 76px;
          border-radius: 20px;
          display: flex;
          align-items: center;
          justify-content: center;
          font-size: 36px;
          background: var(--brand-soft);
          border: 1px solid rgba(0,200,83,0.35);
          margin-bottom: 20px;
          animation: floatGlow 3s ease-in-out infinite;
        }
        .placeholder-title {
          font-size: 1.25rem;
          font-weight: 700;
          color: var(--text);
          margin-bottom: 8px;
        }
        .placeholder-text { max-width: 360px; font-size: 14.5px; }
        .placeholder-hints {
          display: flex;
          flex-wrap: wrap;
          gap: 8px;
          justify-content: center;
          margin-top: 22px;
        }
        .placeholder-hints .meta-chip { background: #f3f6ef; }

        .loading {
          background: var(--surface);
          border: 1px solid var(--border);
          border-radius: 18px;
          text-align: center;
          padding: 56px 30px;
          color: var(--muted);
          font-size: 16px;
          display: flex;
          flex-direction: column;
          align-items: center;
          gap: 16px;
          box-shadow: 0 10px 30px rgba(31,42,36,0.06);
        }
        .loading .big-spinner {
          width: 42px; height: 42px;
          border: 3px solid rgba(0,200,83,0.2);
          border-top-color: var(--brand-dark);
          border-radius: 50%;
          animation: spin 0.8s linear infinite;
        }

        .results-container {
          background: var(--surface);
          border: 1px solid var(--border);
          border-radius: 18px;
          padding: 30px;
          box-shadow: 0 10px 30px rgba(31,42,36,0.06);
          animation: fadeUp 0.5s ease both;
        }

        .results-header {
          margin-bottom: 20px;
          padding-bottom: 18px;
          border-bottom: 1px solid var(--border);
        }

        .results-title {
          font-size: 1.5rem;
          font-weight: 700;
          color: var(--text);
          margin-bottom: 12px;
        }

        .results-meta { display: flex; flex-wrap: wrap; gap: 8px; }
        .meta-chip {
          font-size: 12.5px;
          color: var(--brand-darker);
          background: var(--brand-soft);
          border: 1px solid rgba(0,200,83,0.3);
          padding: 5px 12px;
          border-radius: 999px;
          font-weight: 600;
        }

        .table-container { overflow-x: auto; border-radius: 12px; }

        .results-table {
          width: 100%;
          border-collapse: separate;
          border-spacing: 0;
          margin-top: 6px;
        }

        .results-table th {
          background: #f6f9f2;
          font-weight: 700;
          color: var(--muted);
          text-transform: uppercase;
          font-size: 11.5px;
          letter-spacing: 0.06em;
          padding: 13px 14px;
          text-align: left;
          border-bottom: 1px solid var(--border);
        }

        .results-table td {
          padding: 14px;
          text-align: left;
          border-bottom: 1px solid #eef1ec;
          color: var(--text);
          font-size: 14px;
          vertical-align: top;
        }

        .results-table tbody tr.row-main { transition: background 0.15s; }
        .results-table tbody tr.row-main:hover { background: #f7faf3; }

        .cat-badge {
          display: inline-flex;
          align-items: center;
          padding: 4px 12px;
          border-radius: 999px;
          font-size: 12px;
          font-weight: 600;
          border: 1px solid transparent;
          text-transform: capitalize;
        }
        .category-positive { color: #1f8a4c; background: #e6f6ec; border-color: #b7e4c7; }
        .category-negative { color: #c0392b; background: #fdecea; border-color: #f5c2be; }
        .category-edge { color: #b8860b; background: #fcf3d9; border-color: #f0dca0; }
        .category-authorization { color: #7d3cc0; background: #f3e9fb; border-color: #ddc6f2; }
        .category-non-functional { color: #2b6cb0; background: #e7f0fa; border-color: #c0d8f0; }

        .test-case-id {
          cursor: pointer;
          color: var(--brand-darker);
          font: inherit;
          font-weight: 700;
          padding: 6px 10px;
          border: 0;
          border-radius: 8px;
          background: transparent;
          text-align: left;
          transition: background-color 0.2s;
          display: inline-flex;
          align-items: center;
          gap: 8px;
        }
        .test-case-id:hover { background: var(--brand-soft); }
        .test-case-id.expanded { background: var(--brand-soft); }
        .test-case-id:focus-visible { outline: 2px solid var(--brand-darker); outline-offset: 2px; }

        .expand-icon {
          font-size: 9px;
          transition: transform 0.2s;
          color: var(--muted);
        }
        .expand-icon.expanded { transform: rotate(90deg); color: var(--brand-dark); }

        .expanded-details {
          margin-top: 8px;
          background: #f8faf5;
          border: 1px solid var(--border);
          border-radius: 12px;
          padding: 20px;
          animation: fadeUp 0.3s ease both;
        }

        .details-title { margin-bottom: 16px; color: var(--text); font-size: 15px; font-weight: 700; }

        .step-item {
          background: #fff;
          border: 1px solid var(--border);
          border-radius: 10px;
          padding: 14px;
          margin-bottom: 10px;
          transition: border-color 0.2s, box-shadow 0.2s;
        }
        .step-item:hover {
          border-color: var(--brand);
          box-shadow: 0 4px 12px rgba(0,200,83,0.15);
        }

        .step-header {
          display: grid;
          grid-template-columns: 70px 1fr 1fr 1fr;
          gap: 15px;
          align-items: start;
        }

        .step-id {
          font-weight: 700;
          color: #fff;
          background: linear-gradient(120deg, var(--brand), var(--brand-dark));
          padding: 5px 8px;
          border-radius: 8px;
          text-align: center;
          font-size: 12px;
        }
        .step-description { color: var(--text); line-height: 1.5; font-size: 13.5px; }
        .step-test-data { color: var(--muted); font-style: italic; font-size: 13px; }
        .step-expected { color: #1f8a4c; font-weight: 500; font-size: 13px; }

        .step-labels {
          display: grid;
          grid-template-columns: 70px 1fr 1fr 1fr;
          gap: 15px;
          margin-bottom: 12px;
          font-weight: 700;
          color: var(--muted);
          font-size: 11px;
          text-transform: uppercase;
          letter-spacing: 0.06em;
        }
      `}</style>

      <div className="container">
        <div className="header">
          <span className="badge-pill">
            <span className="badge-dot"></span>
            AI-Powered Test Generation
          </span>
          <div className="header-actions">
            <button
              type="button"
              className="jira-btn"
              onClick={handleConnectJira}
            >
              {jiraSession ? 'JIRA Connected • Disconnect' : 'Connect JIRA'}
            </button>
            <button
              type="button"
              className="reset-btn"
              onClick={handleReset}
            >
              Reset
            </button>
          </div>
          <h1 className="title">User Story to <span className="accent">Tests</span></h1>
          <p className="subtitle">Turn user stories into comprehensive, structured test cases in seconds.</p>
        </div>

        {jiraDialogOpen && (
          <div className="jira-dialog-backdrop" role="presentation">
            <form className="jira-dialog" onSubmit={handleJiraSubmit} aria-label="Connect to Jira">
              <div className="jira-panel-header">
                <h3 className="jira-panel-title">Connect to JIRA</h3>
                <button type="button" className="dialog-close" aria-label="Close Jira login"
                  onClick={() => { setJiraDialogOpen(false); setJiraApiToken('') }}>×</button>
              </div>
              <div className="form-group">
                <label htmlFor="jiraEmail" className="form-label">Jira account email</label>
                <input id="jiraEmail" className="form-input" type="email" autoComplete="email"
                  value={jiraEmail} onChange={event => setJiraEmail(event.target.value)}
                  placeholder="you@example.com" required />
              </div>
              <div className="form-group">
                <label htmlFor="jiraApiToken" className="form-label">Jira API token</label>
                <input id="jiraApiToken" className="form-input" type="password" autoComplete="current-password"
                  value={jiraApiToken} onChange={event => setJiraApiToken(event.target.value)}
                  placeholder="Enter Jira API token" required />
              </div>
              <button type="submit" className="submit-btn" disabled={jiraStatus === 'connecting'}>
                {jiraStatus === 'connecting' ? 'Connecting...' : 'Connect'}
              </button>
              {error && (
                <div className="error-banner" role="alert" style={{ marginTop: '14px', marginBottom: 0 }}>
                  <span>⚠️</span>
                  <div>
                    <div>{error.message}</div>
                    {error.requestId && <div className="error-request-id">Request ID: {error.requestId}</div>}
                  </div>
                </div>
              )}
            </form>
          </div>
        )}

        {jiraStatus !== 'idle' && (
          <div className="jira-panel">
            <div className="jira-panel-header">
              <h3 className="jira-panel-title">JIRA Connection</h3>
              <span className="meta-chip">
                {jiraStatus === 'connecting' ? 'Connecting...' : jiraStatus === 'connected' ? 'Connected' : 'Error'}
              </span>
            </div>

            {jiraStatus === 'connecting' && (
              <div className="loading" style={{ padding: '24px', minHeight: 'unset' }}>
                <span className="big-spinner"></span>
                Authenticating with JIRA...
              </div>
            )}

            {jiraStatus === 'error' && (
              <div className="error-banner" style={{ marginBottom: 0 }}>
                <span>⚠️</span>
                Unable to connect to JIRA. Please verify the account credentials.
              </div>
            )}

            {jiraStatus === 'connected' && (
              <div className="jira-select-grid">
                <div className="form-group">
                  <label htmlFor="jiraProject" className="form-label">JIRA project</label>
                  <select id="jiraProject" className="form-input" value={selectedJiraProjectId}
                    onChange={event => void handleJiraProjectChange(event.target.value)}>
                    <option value="">Select a project</option>
                    {jiraProjects.map(project => (
                      <option key={project.id} value={project.id}>{project.key} - {project.name}</option>
                    ))}
                  </select>
                </div>
                <div className="form-group">
                  <label htmlFor="jiraStory" className="form-label">JIRA user story</label>
                  <select id="jiraStory" className="form-input" value={selectedJiraIssueKey}
                    disabled={!selectedJiraProjectId || jiraStories.length === 0}
                    onChange={event => void handleJiraStoryChange(event.target.value)}>
                    <option value="">Select a user story</option>
                    {jiraStories.map(story => (
                      <option key={story.key} value={story.key}>{story.key} - {story.summary}</option>
                    ))}
                  </select>
                </div>
                {jiraNextPageToken && (
                  <button type="button" className="reset-btn" onClick={() => void handleLoadMoreJiraStories()}>
                    Load more stories
                  </button>
                )}
                {jiraMissingFields.length > 0 && (
                  <div className="jira-missing-fields" role="status">
                    Missing Jira fields: {jiraMissingFields.join(', ')}. Complete required values before generating.
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        <div className="workspace">
          <form onSubmit={handleSubmit} className="form-container" noValidate>
            <p id="story-size-hint" className="form-hint">
              All story fields share a server-configured size limit; requests exceeding it are rejected.
            </p>
            <div className="form-group">
              <label htmlFor="storyTitle" className="form-label">
                Story Title <span className="req">*</span>
              </label>
              <input
                type="text"
                id="storyTitle"
                className="form-input"
                value={formData.storyTitle}
                onChange={(e) => handleInputChange('storyTitle', e.target.value)}
                placeholder="Enter the user story title..."
                required
                aria-describedby="story-size-hint"
                aria-invalid={showRequiredErrors && !formData.storyTitle.trim()}
                spellCheck={false}
                data-gramm="false"
                data-gramm_editor="false"
                data-enable-grammarly="false"
              />
            </div>

            <div className="form-group">
              <label htmlFor="summary" className="form-label">
                Summary <span className="req">*</span>
              </label>
              <textarea
                id="summary"
                className="form-textarea tall"
                value={formData.summary}
                onChange={(e) => handleInputChange('summary', e.target.value)}
                placeholder="Enter a brief summary of the user story..."
                required
                aria-describedby="story-size-hint"
                aria-invalid={showRequiredErrors && !formData.summary.trim()}
                spellCheck={false}
                data-gramm="false"
                data-gramm_editor="false"
                data-enable-grammarly="false"
              />
            </div>

            <div className="form-group">
              <label htmlFor="description" className="form-label">
                Description
              </label>
              <textarea
                id="description"
                className="form-textarea tall"
                value={formData.description}
                onChange={(e) => handleInputChange('description', e.target.value)}
                placeholder="Additional description (optional)..."
                aria-describedby="story-size-hint"
                spellCheck={false}
                data-gramm="false"
                data-gramm_editor="false"
                data-enable-grammarly="false"
              />
            </div>

            <div className="form-group">
              <label htmlFor="acceptanceCriteria" className="form-label">
                Acceptance Criteria <span className="req">*</span>
              </label>
              <textarea
                id="acceptanceCriteria"
                className="form-textarea tall"
                value={formData.acceptanceCriteria}
                onChange={(e) => handleInputChange('acceptanceCriteria', e.target.value)}
                placeholder="Enter the acceptance criteria..."
                required
                aria-describedby="story-size-hint"
                aria-invalid={showRequiredErrors && !formData.acceptanceCriteria.trim()}
                spellCheck={false}
                data-gramm="false"
                data-gramm_editor="false"
                data-enable-grammarly="false"
              />
            </div>

            <div className="form-group">
              <label htmlFor="additionalInfo" className="form-label">
                Additional Info
              </label>
              <textarea
                id="additionalInfo"
                className="form-textarea"
                value={formData.additionalInfo}
                onChange={(e) => handleInputChange('additionalInfo', e.target.value)}
                placeholder="Any additional information (optional)..."
                aria-describedby="story-size-hint"
                spellCheck={false}
                data-gramm="false"
                data-gramm_editor="false"
                data-enable-grammarly="false"
              />
            </div>

            <button
              type="submit"
              className="submit-btn"
              disabled={isLoading}
            >
              {isLoading && <span className="btn-spinner"></span>}
              {isLoading ? 'Generating...' : '✨ Generate Test Cases'}
            </button>
          </form>

          <div className="output-col">
              {error && (
                <div className="error-banner" role="alert">
                  <span aria-hidden="true">⚠️</span>
                  <div>
                    <div>{error.message}</div>
                    {error.retryAfterSeconds !== undefined && <div>Try again after {error.retryAfterSeconds} seconds.</div>}
                    {error.requestId && <div>Request ID: {error.requestId}</div>}
                  </div>
                </div>
              )}

              {isLoading && (
                <div className="loading" role="status">
                  <span className="big-spinner" aria-hidden="true"></span>
                  {progress.length ? progressMessage(progress[progress.length - 1]) : 'Generating test cases...'}
                </div>
              )}

              {progress.length > 0 && (
                <div className="routing-status" role="log" aria-live="off" aria-label="LangChain model routing">
                  <strong>LangChain model routing</strong>
                  <ol>
                    {progress.map(event => <li key={event.attempt}>{progressMessage(event)}</li>)}
                  </ol>
                </div>
              )}

              {!isLoading && !results && !error && (
                <div className="placeholder-card">
                  <div className="placeholder-icon">🧪</div>
                  <div className="placeholder-title">Your test cases will appear here</div>
                  <p className="placeholder-text">
                    Fill in the story details on the left and hit Generate. We'll craft
                    positive, negative, edge, and more test cases for you.
                  </p>
                  <div className="placeholder-hints">
                    <span className="meta-chip">Positive</span>
                    <span className="meta-chip">Negative</span>
                    <span className="meta-chip">Edge</span>
                    <span className="meta-chip">Authorization</span>
                  </div>
                </div>
              )}

              {!isLoading && results && (
                <div className="results-container">
                  <div className="routing-status" role="status">
                    {routing?.fallbackUsed === true
                      ? <>Generated using an alternative model or provider{fallbackReason ? ` because ${fallbackReason}` : ''}.</>
                      : provider ? <>Generated with {provider}.</> : <>Generation completed.</>}
                  </div>
                  <div className="results-header">
                    <h2 className="results-title">Generated Test Cases</h2>
                    <div className="results-meta">
                      <span className="meta-chip">{results.cases.length} test case(s)</span>
                      {hasRouting && <span className="meta-chip">Provider: {provider ?? 'unavailable'}</span>}
                      {safeModel && <span className="meta-chip">Model: {safeModel}</span>}
                      {tokens !== undefined && (hasRouting ? routing?.usageAvailable === true : true)
                        ? <span className="meta-chip">{hasRouting ? 'Reported tokens' : 'Legacy reported tokens'}: {tokens}</span>
                        : <span className="meta-chip">Usage unavailable</span>}
                    </div>
                  </div>

                  <div className="table-container">
                    <table className="results-table">
                      <thead>
                        <tr>
                          <th>Test Case ID</th>
                          <th>Title</th>
                          <th>Category</th>
                          <th>Expected Result</th>
                        </tr>
                      </thead>
                      <tbody>
                        {results.cases.map((testCase: TestCase, index: number) => (
                          <Fragment key={`${testCase.id}-${index}`}>
                            <tr className="row-main">
                              <td>
                                <button
                                  type="button"
                                  className={`test-case-id ${expandedTestCases.has(testCase.id) ? 'expanded' : ''}`}
                                  onClick={() => toggleTestCaseExpansion(testCase.id)}
                                  aria-expanded={expandedTestCases.has(testCase.id)}
                                  aria-controls={expandedTestCases.has(testCase.id) ? `test-case-details-${index}` : undefined}
                                >
                                  <span aria-hidden="true" className={`expand-icon ${expandedTestCases.has(testCase.id) ? 'expanded' : ''}`}>
                                    ▶
                                  </span>
                                  {testCase.id}
                                </button>
                              </td>
                              <td>{testCase.title}</td>
                              <td>
                                <span className={`cat-badge category-${testCase.category.toLowerCase()}`}>
                                  {testCase.category}
                                </span>
                              </td>
                              <td>{testCase.expectedResult}</td>
                            </tr>
                            {expandedTestCases.has(testCase.id) && (
                              <tr id={`test-case-details-${index}`}>
                                <td colSpan={4}>
                                  <div className="expanded-details">
                                    <h4 className="details-title">Test Steps for {testCase.id}</h4>
                                    <div className="step-labels">
                                      <div>Step ID</div>
                                      <div>Step Description</div>
                                      <div>Test Data</div>
                                      <div>Expected Result</div>
                                    </div>
                                    {testCase.steps.map((step, index) => (
                                      <div key={index} className="step-item">
                                        <div className="step-header">
                                          <div className="step-id">S{String(index + 1).padStart(2, '0')}</div>
                                          <div className="step-description">{step}</div>
                                          <div className="step-test-data">{testCase.testData || 'N/A'}</div>
                                          <div className="step-expected">
                                            {index === testCase.steps.length - 1 ? testCase.expectedResult : 'Step completed successfully'}
                                          </div>
                                        </div>
                                      </div>
                                    ))}
                                  </div>
                                </td>
                              </tr>
                            )}
                          </Fragment>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
        </div>
      </div>
    </div>
  )
}

export default App
