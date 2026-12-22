import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import express from 'express'
import { GenerationMetrics } from '../observability/generationMetrics'
import { GenerateRequestSchema } from '../schemas'
import { GenerationError } from '../services/generationError'
import { GenerationService, RequestCancelled } from '../services/generationService'

export function createRoutedGenerateRouter(service: GenerationService, metrics: GenerationMetrics): express.Router {
  const router = express.Router()
  router.post('/', async (req, res): Promise<void> => {
    const requestId = typeof res.locals.requestId === 'string' ? res.locals.requestId : randomUUID()
    const startedAt = typeof res.locals.startedAt === 'number' ? res.locals.startedAt : Date.now()
    const controller = new AbortController()
    const onClose = () => { if (!res.writableEnded) controller.abort() }
    const onError = () => controller.abort()
    res.on('close', onClose)
    res.on('error', onError)
    const wantsStream = req.accepts(['application/json', 'text/event-stream']) === 'text/event-stream'
    let heartbeat: ReturnType<typeof setInterval> | undefined
    const send = async (event: string, data: unknown): Promise<void> => {
      if (controller.signal.aborted || res.destroyed) throw new RequestCancelled()
      if (!res.headersSent) {
        res.set({
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache, no-transform',
          'X-Accel-Buffering': 'no'
        })
        res.flushHeaders()
        heartbeat = setInterval(() => {
          if (!res.destroyed && !res.writableEnded && !res.writableNeedDrain) res.write(': keep-alive\n\n')
        }, 10000)
      }
      if (!res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)) {
        const deliverySignal = AbortSignal.any([
          controller.signal, AbortSignal.timeout(Math.max(1, 45000 - (Date.now() - startedAt)))
        ])
        try {
          await once(res, 'drain', { signal: deliverySignal })
        } catch {
          if (controller.signal.aborted) throw new RequestCancelled()
          throw new GenerationError(504, 'GENERATION_TIMEOUT', 'Generation stream delivery timed out')
        }
      }
    }
    let outcome = 'INTERNAL_ERROR'
    try {
      const request = GenerateRequestSchema.safeParse(req.body)
      if (!request.success) throw new GenerationError(400, 'INVALID_REQUEST', 'Invalid story input')
      const result = await service.generate(
        request.data, requestId, startedAt, controller.signal,
        wantsStream ? event => send('progress', event) : undefined
      )
      outcome = 'success'
      if (wantsStream) {
        await send('result', result)
        res.end()
      } else {
        res.json(result)
      }
    } catch (error) {
      if (error instanceof RequestCancelled || controller.signal.aborted) {
        outcome = 'cancelled'
        res.destroy()
        return
      }
      const failure = error instanceof GenerationError
        ? error : new GenerationError(500, 'INTERNAL_ERROR', 'Internal server error')
      outcome = failure.code
      const body = {
        error: failure.message,
        code: failure.code,
        requestId,
        ...(failure.retryAfterSeconds !== undefined ? { retryAfterSeconds: failure.retryAfterSeconds } : {})
      }
      if (res.headersSent) {
        try {
          await send('error', { ...body, status: failure.status })
          res.end()
        } catch {
          outcome = controller.signal.aborted ? 'cancelled' : 'INTERNAL_ERROR'
          if (!controller.signal.aborted) console.error('Generation stream delivery failed')
          res.destroy()
        }
      } else {
        res.status(failure.status).json(body)
      }
    } finally {
      if (heartbeat) clearInterval(heartbeat)
      res.off('close', onClose)
      res.off('error', onError)
      metrics.record({ event: 'generation', requestId, outcome, durationMs: Date.now() - startedAt })
    }
  })
  return router
}
