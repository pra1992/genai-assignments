import { JiraApiClient } from './JiraApiClient.js';

export class JiraService {
  constructor(sessionStore) {
    this.sessionStore = sessionStore;
  }

  createSession(config) {
    this.validateConfig(config);
    return this.sessionStore.create(config);
  }

  async testSession(sessionId) {
    const config = this.requireConfig(sessionId);
    const client = new JiraApiClient(config);
    const connection = await client.testConnection();
    const projectInput = String(config.projectKey || '').trim();
    const normalizedInput = projectInput.toUpperCase();
    const compactInput = normalizedInput.replace(/[^A-Z0-9]/g, '');
    const matchedProject =
      connection.projects.find((project) =>
        project.key.trim().toUpperCase() === normalizedInput
      ) ||
      connection.projects.find((project) =>
        project.name.trim().toUpperCase() === normalizedInput
      ) ||
      connection.projects.find((project) => {
        const compactName = project.name.toUpperCase().replace(/[^A-Z0-9]/g, '');
        return compactInput.length >= 3 &&
          (compactName.includes(compactInput) || compactInput.includes(compactName));
      }) ||
      connection.projects.find((project) => {
        const inputWords = projectInput.toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean);
        const nameWords = project.name.toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean);
        const meaningfulWords = inputWords.filter((word) => word.length >= 3);
        return meaningfulWords.length > 0 &&
          meaningfulWords.every((word) => nameWords.some((nameWord) => nameWord.includes(word)));
      });

    if (matchedProject) {
      this.sessionStore.update(sessionId, {
        projectKey: matchedProject.key,
        projectName: matchedProject.name
      });
    }

    return {
      connected: true,
      user: connection.user,
      projectKey: matchedProject?.key || config.projectKey,
      projectName: matchedProject?.name || null,
      projectFound: Boolean(matchedProject),
      projectCount: connection.projects.length
    };
  }

  async listProjects(sessionId) {
    const config = this.requireConfig(sessionId);
    const client = new JiraApiClient(config);
    const connection = await client.testConnection();
    return connection.projects;
  }

  async fetchStories(sessionId) {
    const config = this.requireConfig(sessionId);
    const client = new JiraApiClient(config);
    const stories = await client.fetchStories(config.maxResults);
    return {
      projectKey: config.projectKey,
      totalStories: stories.length,
      fetchedAt: new Date().toISOString(),
      userStories: stories
    };
  }

  deleteSession(sessionId) {
    this.sessionStore.delete(sessionId);
  }

  requireConfig(sessionId) {
    const config = this.sessionStore.get(sessionId);
    if (!config) {
      const error = new Error('Jira session not found or expired');
      error.statusCode = 404;
      throw error;
    }
    return config;
  }

  validateConfig(config) {
    const required = ['baseUrl', 'email', 'apiToken', 'projectKey'];
    for (const field of required) {
      if (!config[field] || !String(config[field]).trim()) {
        const error = new Error(`${field} is required`);
        error.statusCode = 400;
        throw error;
      }
    }

    let url;
    try {
      url = new URL(config.baseUrl);
    } catch {
      const error = new Error('Jira base URL is invalid');
      error.statusCode = 400;
      throw error;
    }
    if (!['http:', 'https:'].includes(url.protocol)) {
      const error = new Error('Jira base URL must use HTTP or HTTPS');
      error.statusCode = 400;
      throw error;
    }

    const maxResults = Number(config.maxResults ?? 100);
    if (!Number.isInteger(maxResults) || maxResults < 1 || maxResults > 1000) {
      const error = new Error('Maximum stories must be between 1 and 1000');
      error.statusCode = 400;
      throw error;
    }
  }
}
