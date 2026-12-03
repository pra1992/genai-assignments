import axios from 'axios';

export class JiraApiClient {
  constructor(config) {
    this.baseUrl = config.baseUrl.replace(/\/+$/, '');
    this.projectKey = config.projectKey;
    this.client = axios.create({
      baseURL: `${this.baseUrl}/rest/api/3`,
      timeout: 15000,
      auth: {
        username: config.email,
        password: config.apiToken
      },
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json'
      }
    });
  }

  async testConnection() {
    const [userResponse, projectsResponse] = await Promise.all([
      this.client.get('/myself'),
      this.client.get('/project/search', {
        params: { orderBy: 'name', maxResults: 100 }
      })
    ]);

    return {
      user: {
        accountId: userResponse.data.accountId,
        displayName: userResponse.data.displayName,
        emailAddress: userResponse.data.emailAddress
      },
      projects: (projectsResponse.data.values || projectsResponse.data || []).map((project) => ({
        id: project.id,
        key: project.key,
        name: project.name
      }))
    };
  }

  async fetchStories(maxResults = 100) {
    const fields = [
      'key',
      'summary',
      'description',
      'status',
      'priority',
      'assignee',
      'reporter',
      'created',
      'updated',
      'components',
      'labels',
      'fixVersions',
      'customfield_10016',
      'issuelinks'
    ].join(',');
    const jql = `project = ${this.projectKey} AND issuetype = Story ORDER BY created DESC`;
    const issues = [];
    let nextPageToken = null;

    do {
      const pageSize = Math.min(100, maxResults - issues.length);
      if (pageSize <= 0) break;

      const params = {
        jql,
        maxResults: pageSize,
        fields
      };
      if (nextPageToken) params.nextPageToken = nextPageToken;

      const response = await this.client.get('/search/jql', { params });
      const pageIssues = response.data.issues || [];
      issues.push(...pageIssues);
      nextPageToken = response.data.nextPageToken || null;
    } while (nextPageToken && issues.length < maxResults);

    return issues.slice(0, maxResults).map((issue) => this.normalizeStory(issue));
  }

  normalizeStory(issue) {
    const fields = issue.fields || {};
    return {
      key: issue.key,
      summary: fields.summary || 'Untitled User Story',
      description: this.extractText(fields.description) || 'No description available',
      status: {
        name: fields.status?.name || 'Unknown',
        category: fields.status?.statusCategory?.name || 'Unknown'
      },
      priority: {
        name: fields.priority?.name || 'None',
        id: fields.priority?.id || null
      },
      assignee: fields.assignee ? {
        displayName: fields.assignee.displayName,
        emailAddress: fields.assignee.emailAddress,
        accountId: fields.assignee.accountId
      } : null,
      reporter: fields.reporter ? {
        displayName: fields.reporter.displayName,
        emailAddress: fields.reporter.emailAddress,
        accountId: fields.reporter.accountId
      } : null,
      created: fields.created || null,
      updated: fields.updated || null,
      components: (fields.components || []).map((component) => component.name),
      labels: fields.labels || [],
      fixVersions: (fields.fixVersions || []).map((version) => version.name),
      storyPoints: fields.customfield_10016 ?? null,
      issueLinks: (fields.issuelinks || []).map((link) => ({
        type: link.type?.name,
        direction: link.type?.inward || link.type?.outward,
        linkedIssue: link.inwardIssue?.key || link.outwardIssue?.key
      })),
      url: `${this.baseUrl}/browse/${issue.key}`,
      sourceType: 'jira',
      sourceProjectKey: this.projectKey
    };
  }

  extractText(value) {
    if (!value) return '';
    if (typeof value === 'string') return value;
    if (Array.isArray(value)) {
      return value.map((item) => this.extractText(item)).filter(Boolean).join('\n');
    }
    if (typeof value === 'object') {
      if (typeof value.text === 'string') return value.text;
      if (value.content) return this.extractText(value.content);
    }
    return '';
  }
}
