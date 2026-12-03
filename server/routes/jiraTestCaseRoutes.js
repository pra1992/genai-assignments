import express from 'express';

export function createJiraTestCaseRouter(contextService) {
  const router = express.Router();

  router.post('/context', async (req, res) => {
    try {
      const context = await contextService.getGenerationContext(req.body.storyKey, {
        countMode: req.body.countMode,
        count: req.body.count
      });
      res.json({
        success: true,
        ...context
      });
    } catch (error) {
      console.error('Jira test-case context retrieval failed:', error.message);
      res.status(error.statusCode || 500).json({
        error: error.message || 'Failed to prepare Jira test-case generation context'
      });
    }
  });

  return router;
}
