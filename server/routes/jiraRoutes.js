import express from 'express';

export function createJiraRouter(jiraService, ingestionService) {
  const router = express.Router();

  router.post('/sessions', (req, res) => {
    try {
      const session = jiraService.createSession({
        baseUrl: req.body.baseUrl,
        email: req.body.email,
        apiToken: req.body.apiToken,
        projectKey: String(req.body.projectKey || '').trim().toUpperCase(),
        maxResults: req.body.maxResults
      });
      res.status(201).json(session);
    } catch (error) {
      res.status(error.statusCode || 400).json({
        error: error.message
      });
    }
  });

  router.post('/sessions/:sessionId/test', async (req, res) => {
    try {
      const result = await jiraService.testSession(req.params.sessionId);
      res.json(result);
    } catch (error) {
      const status = error.statusCode || (
        error.response?.status === 401 || error.response?.status === 403 ? 401 : 502
      );
      res.status(status).json({
        error: status === 401
          ? 'Jira authentication failed. Verify the account email and API token.'
          : error.response?.data?.errorMessages?.join(', ') || error.message
      });
    }
  });

  router.get('/sessions/:sessionId/projects', async (req, res) => {
    try {
      const projects = await jiraService.listProjects(req.params.sessionId);
      res.json({ projects });
    } catch (error) {
      const status = error.statusCode || (
        error.response?.status === 401 || error.response?.status === 403 ? 401 : 502
      );
      res.status(status).json({
        error: status === 401
          ? 'Jira authentication failed.'
          : error.response?.data?.errorMessages?.join(', ') || error.message
      });
    }
  });

  router.post('/sessions/:sessionId/stories', async (req, res) => {
    try {
      const preview = await jiraService.fetchStories(req.params.sessionId);
      res.json(preview);
    } catch (error) {
      const status = error.statusCode || (
        error.response?.status === 401 || error.response?.status === 403 ? 401 : 502
      );
      res.status(status).json({
        error: status === 401
          ? 'Jira authentication failed.'
          : error.response?.data?.errorMessages?.join(', ') || error.message
      });
    }
  });

  router.delete('/sessions/:sessionId', (req, res) => {
    jiraService.deleteSession(req.params.sessionId);
    res.status(204).send();
  });

  router.post('/sessions/:sessionId/ingest', async (req, res) => {
    try {
      if (!ingestionService) {
        return res.status(503).json({ error: 'MongoDB ingestion service is unavailable.' });
      }
      const result = await ingestionService.ingestSession(req.params.sessionId);
      res.json(result);
    } catch (error) {
      const status = error.statusCode || (
        error.response?.status === 401 || error.response?.status === 403 ? 401 : 502
      );
      res.status(status).json({
        error: status === 401
          ? 'Jira authentication failed.'
          : error.response?.data?.errorMessages?.join(', ') || error.message
      });
    }
  });

  return router;
}
