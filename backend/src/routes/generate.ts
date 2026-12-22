import express from 'express'
import { GroqClient, GroqHttpError, GroqResponse } from '../llm/groqClient'
import { GenerateRequestSchema, GeneratedCasesSchema } from '../schemas'
import { SYSTEM_PROMPT, buildPrompt } from '../prompt'
import { ProviderError } from '../llm/errors'

export function createGenerateRouter(
  createClient: () => { generateTests(systemPrompt: string, userPrompt: string, acceptanceCriteria: string): Promise<GroqResponse> } = () => new GroqClient()
): express.Router {
  const router = express.Router()

  router.post('/', async (req: express.Request, res: express.Response): Promise<void> => {
    try {
      const validationResult = GenerateRequestSchema.safeParse(req.body)
      if (!validationResult.success) {
        res.status(400).json({
          error: `Validation error: ${validationResult.error.message}`
        })
        return
      }

      const userPrompt = buildPrompt(validationResult.data)
      const groqClient = createClient()

      try {
        const groqResponse = await groqClient.generateTests(SYSTEM_PROMPT, userPrompt, validationResult.data.acceptanceCriteria)

        let parsedResponse: unknown
        try {
          parsedResponse = JSON.parse(groqResponse.content)
        } catch (parseError) {
          res.status(502).json({ error: 'LLM returned invalid JSON format' })
          return
        }

        const responseValidation = GeneratedCasesSchema.safeParse(parsedResponse)
        if (!responseValidation.success) {
          res.status(502).json({ error: 'LLM response does not match expected schema' })
          return
        }

        res.json({
          ...responseValidation.data,
          model: groqResponse.model,
          promptTokens: groqResponse.promptTokens,
          completionTokens: groqResponse.completionTokens,
          ...(groqResponse.routing ? { routing: groqResponse.routing } : {})
        })
      } catch (llmError) {
        console.error(llmError instanceof GroqHttpError
          ? `LLM generation failed: HTTP ${llmError.status}`
          : llmError instanceof ProviderError
            ? `LLM generation failed: ${llmError.kind}`
            : 'LLM generation failed')
        res.status(502).json({ error: 'Failed to generate tests from LLM service' })
      }
    } catch (error) {
      console.error('Error in generate route')
      res.status(500).json({ error: 'Internal server error' })
    }
  })

  return router
}

export const generateRouter = createGenerateRouter()
