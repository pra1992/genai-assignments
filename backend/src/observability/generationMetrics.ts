import { Provider, TaskTier } from '../llm/modelRegistry'

type Event = {
  event: 'attempt' | 'generation' | 'fallback'
  requestId: string
  outcome: string
  durationMs?: number
  provider?: Provider
  modelId?: string
  attempt?: number
  complexity?: TaskTier
  promptTokens?: number
  completionTokens?: number
}

export class GenerationMetrics {
  private readonly counts = new Map<string, number>()
  private readonly totals = new Map<string, number>()

  record(event: Event): void {
    const key = [event.event, event.provider ?? '', event.outcome].join(':')
    this.counts.set(key, (this.counts.get(key) ?? 0) + 1)
    for (const field of ['durationMs', 'promptTokens', 'completionTokens'] as const) {
      const value = event[field]
      if (value !== undefined) {
        const totalKey = `${key}:${field}`
        this.totals.set(totalKey, (this.totals.get(totalKey) ?? 0) + value)
      }
    }
    console.log(JSON.stringify({ policyVersion: '1', ...event }))
  }

  snapshot(): { counts: ReadonlyMap<string, number>; totals: ReadonlyMap<string, number> } {
    return { counts: new Map(this.counts), totals: new Map(this.totals) }
  }
}
