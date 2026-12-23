const WINDOW_MS = 60_000;

export class PersistentOperations {
  constructor({ now = Date.now, log = entry => console.log(JSON.stringify(entry)) } = {}) {
    this.now = now;
    this.startedAt = now();
    this.log = log;
    this.generationArrivals = [];
    this.otherArrivals = [];
    this.inFlight = 0;
    this.stats = {
      requests: 0, errors: 0, rateLimited: 0, completedGenerations: 0, revisions: 0,
      responseClasses: { '2xx': 0, '3xx': 0, '4xx': 0, '5xx': 0 },
      reviews: { approve: 0, reject: 0, edit: 0 },
      stages: {}, providers: {}, fallbackAttempts: 0, retryAttempts: 0
    };
  }

  middleware() {
    return (req, res, next) => {
      const start = this.now();
      const generation = req.method === 'POST' && /^\/conversations\/[^/]+\/executions\/?$/i.test(req.path);
      req.persistent = { category: generation ? 'generation' : 'other' };
      const identifiers = /^\/conversations\/([0-9a-f-]{36})(?:\/executions\/([0-9a-f-]{36}))?/i.exec(req.path);
      if (identifiers) {
        req.persistent.conversationId = identifiers[1];
        if (identifiers[2]) req.persistent.executionId = identifiers[2];
      }
      res.on('finish', () => {
        this.stats.requests++;
        if (res.statusCode >= 400) this.stats.errors++;
        if (res.statusCode === 429) this.stats.rateLimited++;
        const statusClass = `${Math.floor(res.statusCode / 100)}xx`;
        if (Object.hasOwn(this.stats.responseClasses, statusClass)) this.stats.responseClasses[statusClass]++;
        this.log({
          event: 'persistent_request', correlationId: req.correlationId,
          category: req.persistent.category, method: req.method, status: res.statusCode,
          durationMs: Math.max(0, this.now() - start),
          ...(req.persistent.conversationId ? { conversationId: req.persistent.conversationId } : {}),
          ...(req.persistent.executionId ? { executionId: req.persistent.executionId } : {}),
          ...(req.persistent.errorCode ? { errorCode: req.persistent.errorCode } : {})
        });
      });
      if (req.method === 'GET' && /^\/health\/?$/i.test(req.path)) return next();
      const arrivals = generation ? this.generationArrivals : this.otherArrivals;
      while (arrivals.length && arrivals[0] <= start - WINDOW_MS) arrivals.shift();
      const limit = generation ? 10 : 60;
      if (arrivals.length >= limit) {
        const retryAfter = Math.max(1, Math.ceil((arrivals[0] + WINDOW_MS - start) / 1000));
        return this.reject(req, res, retryAfter);
      }
      arrivals.push(start);
      next();
    };
  }

  reject(req, res, retryAfter) {
    req.persistent.errorCode = 'RATE_LIMITED';
    res.set('Retry-After', String(retryAfter));
    return res.status(429).json({ error: {
      code: 'RATE_LIMITED', message: 'Persistent generation request limit reached',
      retryable: true, correlationId: req.correlationId
    } });
  }

  async generation(req, res, work) {
    if (this.inFlight >= 2) {
      this.reject(req, res, 1);
      return;
    }
    this.inFlight++;
    try {
      await work();
    } finally {
      this.inFlight--;
    }
  }

  observe(event, context) {
    const stage = this.stats.stages[event.stage] || { count: 0, failures: 0, totalMs: 0, maxMs: 0 };
    stage.count++;
    if (event.status !== 'succeeded') stage.failures++;
    stage.totalMs += event.durationMs;
    stage.maxMs = Math.max(stage.maxMs, event.durationMs);
    this.stats.stages[event.stage] = stage;
    if (event.provider) {
      const provider = this.stats.providers[event.provider] || { attempts: 0, failures: 0, totalMs: 0, stages: {}, usage: { inputTokens: 0, outputTokens: 0 } };
      provider.attempts++;
      if (event.status !== 'succeeded') provider.failures++;
      provider.totalMs += event.durationMs;
      const providerStage = provider.stages[event.stage] || { attempts: 0, failures: 0, totalMs: 0, maxMs: 0 };
      providerStage.attempts++;
      if (event.status !== 'succeeded') providerStage.failures++;
      providerStage.totalMs += event.durationMs;
      providerStage.maxMs = Math.max(providerStage.maxMs, event.durationMs);
      provider.stages[event.stage] = providerStage;
      provider.usage.inputTokens += event.usage?.inputTokens || 0;
      provider.usage.outputTokens += event.usage?.outputTokens || 0;
      this.stats.providers[event.provider] = provider;
      if (event.retry) this.stats.retryAttempts++;
      if (event.fallback) this.stats.fallbackAttempts++;
    }
    this.log({
      event: 'persistent_stage', correlationId: context.correlationId,
      conversationId: context.conversationId, executionId: context.executionId,
      stage: event.stage, status: event.status, durationMs: event.durationMs,
      ...(event.provider ? { provider: event.provider, model: event.model, retry: event.retry, fallback: event.fallback } : {}),
      ...(event.usage ? { usage: event.usage } : {})
    });
  }

  snapshot() {
    return structuredClone({
      ...this.stats, inFlightGenerations: this.inFlight, windowMs: WINDOW_MS,
      uptimeMs: Math.max(0, this.now() - this.startedAt)
    });
  }
}
