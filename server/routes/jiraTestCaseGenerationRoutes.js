import express from 'express';

export function createJiraTestCaseGenerationRouter(generationService) {
  const router = express.Router();

  router.post('/generate', async (req, res) => {
    try {
      const result = await generationService.generate({
        storyKey: req.body.storyKey,
        countMode: req.body.countMode,
        count: req.body.count
      });
      res.json(result);
    } catch (error) {
      console.error('Jira test-case generation failed:', error.message);
      res.status(error.statusCode || 502).json({
        error: error.message || 'Test-case generation failed'
      });
    }
  });

  return router;
}
