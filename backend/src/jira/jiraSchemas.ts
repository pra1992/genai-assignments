import { z } from 'zod'
import { JiraError } from './jiraErrors'

export const JiraCredentialsSchema = z.object({
  email: z.string().trim().max(254).email(),
  apiToken: z.string().trim().min(1).max(4096).regex(/^[\x21-\x7e]+$/)
}).strict()

export type JiraCredentials = z.infer<typeof JiraCredentialsSchema>

export const JiraAccountSchema = z.object({
  accountId: z.string().min(1),
  active: z.boolean()
})

export const JiraProjectSchema = z.object({
  id: z.string().trim().min(1).max(64),
  key: z.string().trim().min(1).max(64),
  name: z.string().trim().min(1).max(255)
})

export const JiraProjectSearchSchema = z.object({
  values: z.array(JiraProjectSchema).max(50),
  startAt: z.number().int().nonnegative(),
  maxResults: z.number().int().min(1).max(50),
  total: z.number().int().nonnegative(),
  isLast: z.boolean()
})

export const JiraIssueTypeSchema = z.object({
  id: z.string().trim().min(1).max(64),
  name: z.string().trim().min(1).max(255)
})

export const JiraStoryIssueSchema = z.object({
  id: z.string().trim().min(1).max(64),
  key: z.string().trim().min(1).max(64),
  fields: z.object({
    project: z.object({ id: z.string().optional(), key: z.string().optional() }).optional(),
    summary: z.unknown().optional(),
    description: z.unknown().optional(),
    status: z.object({ name: z.string().trim().min(1).max(255) }).optional(),
    issuetype: z.object({ id: z.string().optional(), name: z.string().trim().min(1).max(255) }).optional()
  }).passthrough()
})

export const JiraStorySearchSchema = z.object({
  issues: z.array(JiraStoryIssueSchema).max(50),
  nextPageToken: z.string().min(1).max(1024).optional(),
  isLast: z.boolean().optional()
})

export function configuredJiraSite(value: string | undefined): string {
  try {
    const url = new URL(value || '')
    if (url.protocol !== 'https:' || !url.hostname.endsWith('.atlassian.net') ||
        url.username || url.password || url.search || url.hash ||
        (url.port && url.port !== '443') || url.pathname !== '/') {
      throw new Error('Invalid site')
    }
    return url.origin
  } catch {
    throw new JiraError('JIRA_CONFIGURATION_ERROR', 502,
      'Configure JIRA_BASE_URL as your HTTPS Jira Cloud site, such as https://your-company.atlassian.net.')
  }
}
