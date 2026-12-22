import express from 'express'
import cors from 'cors'
import dotenv from 'dotenv'
import path from 'path'
import { randomUUID } from 'node:crypto'
import { createGenerateRouter } from './routes/generate'
import { jiraRouter } from './routes/jira'
import { loadModelRegistry } from './llm/modelRegistry'
import { groqSdkBaseUrl } from './llm/langchainClient'
import { GenerationMetrics } from './observability/generationMetrics'
import { GenerationService } from './services/generationService'
import { createRoutedGenerateRouter } from './routes/routedGenerate'

// Load environment variables from root directory
const envPath = path.join(__dirname, '../../.env')
console.log(`Loading .env from: ${envPath}`)
dotenv.config({ path: envPath })

const modelRegistry = loadModelRegistry(process.env)
if (modelRegistry.routingEnabled && modelRegistry.models.some(model => model.provider === 'groq' && model.enabled)) {
  groqSdkBaseUrl(modelRegistry.groqBaseUrl)
}

// Debug environment variables
console.log('Environment variables loaded:')
console.log(`PORT: ${process.env.PORT}`)
console.log(`CORS_ORIGIN: ${process.env.CORS_ORIGIN}`)
console.log(`groq_API_KEY: ${process.env.groq_API_KEY ? 'SET' : 'NOT SET'}`)
console.log(`groq_MODEL: ${process.env.groq_MODEL}`)
console.log(`JIRA_BASE_URL: ${process.env.JIRA_BASE_URL || 'NOT SET'}`)
console.log(`JIRA_EMAIL: ${process.env.JIRA_EMAIL ? 'SET' : 'NOT SET'}`)
console.log(`JIRA_PROJECT_KEY: ${process.env.JIRA_PROJECT_KEY || 'NOT SET'}`)

const app = express()
const PORT = process.env.PORT || 8080
const generationMetrics = new GenerationMetrics()

// Middleware
app.use(cors({
  origin: process.env.CORS_ORIGIN || 'http://localhost:5173',
  credentials: true
}))
app.use('/api/generate-tests', (_req, res, next) => {
  res.locals.requestId = randomUUID()
  res.locals.startedAt = Date.now()
  next()
})
app.use('/api/jira', jiraRouter)
app.use(express.json({ limit: modelRegistry.routingEnabled ? modelRegistry.maxBodyBytes : '10mb' }))
app.use(express.urlencoded({ extended: true }))

// Health check endpoint
app.get('/api/health', (req, res) => {
  res.json({ status: 'OK', timestamp: new Date().toISOString() })
})

// API routes
app.use('/api/generate-tests', modelRegistry.routingEnabled
  ? createRoutedGenerateRouter(new GenerationService(modelRegistry, process.env, generationMetrics), generationMetrics)
  : createGenerateRouter())

// Error handling middleware
app.use((err: Error & { status?: number }, req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (modelRegistry.routingEnabled && req.path === '/api/generate-tests' && (err.status === 413 || err.status === 400)) {
    generationMetrics.record({
      event: 'generation', requestId: res.locals.requestId,
      outcome: err.status === 413 ? 'CONTEXT_LIMIT' : 'INVALID_REQUEST',
      durationMs: Date.now() - res.locals.startedAt
    })
    res.status(err.status).json({
      error: err.status === 413 ? 'Request body exceeds the configured size limit' : 'Invalid JSON request body',
      code: err.status === 413 ? 'CONTEXT_LIMIT' : 'INVALID_REQUEST',
      requestId: res.locals.requestId
    })
    return
  }
  console.error('HTTP request failed')
  res.status(500).json({ error: 'Internal server error' })
})

// 404 handler
app.use('*', (req, res) => {
  res.status(404).json({
    error: 'Route not found'
  })
})

// Start server
app.listen(PORT, () => {
  console.log(`🚀 Backend server running on port ${PORT}`)
  console.log(`📡 API available at http://localhost:${PORT}/api`)
  console.log(`🔍 Health check at http://localhost:${PORT}/api/health`)
})