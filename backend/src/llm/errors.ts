export type ProviderErrorKind =
  | 'rate_limit' | 'unavailable' | 'timeout' | 'context_limit'
  | 'provider_configuration' | 'refusal' | 'invalid_request' | 'invalid_output' | 'unknown'

export class ProviderError extends Error {
  constructor(readonly kind: ProviderErrorKind, readonly status?: number, readonly retryAfterSeconds?: number) {
    super(`Model provider error: ${kind}`)
    this.name = 'ProviderError'
  }
}

export function classifyProviderError(error: unknown): ProviderError {
  if (error instanceof ProviderError) return error
  if (!error || typeof error !== 'object') return new ProviderError('unknown')
  const value = error as Record<string, unknown>
  const status = typeof value.status === 'number' && Number.isInteger(value.status) ? value.status : undefined
  const nested = value.error && typeof value.error === 'object' ? value.error as Record<string, unknown> : undefined
  const code = typeof value.code === 'string' ? value.code :
    typeof value.errorCode === 'string' ? value.errorCode : nested?.code
  const name = typeof value.name === 'string' ? value.name : ''
  let retryAfterSeconds: number | undefined
  const headers = value.headers
  if (headers instanceof Headers) {
    const retryAfter = headers.get('retry-after')
    if (retryAfter && /^\d+$/.test(retryAfter)) {
      const seconds = Number(retryAfter)
      if (Number.isSafeInteger(seconds) && seconds <= 3600) retryAfterSeconds = seconds
    }
  }
  if (code === 'context_length_exceeded' || code === 'prompt_too_long') return new ProviderError('context_limit', status)
  if (status === 400 && value.type === 'invalid_request_error' &&
    typeof value.apiMessage === 'string' && /^prompt is too long(?::|$)/i.test(value.apiMessage)) {
    return new ProviderError('context_limit', status)
  }
  if (code === 'content_filter' || code === 'content_policy_violation') return new ProviderError('refusal', status)
  if (code === 'insufficient_quota' || code === 'billing_not_active' || code === 'credit_balance_exhausted') {
    return new ProviderError('provider_configuration', status)
  }
  if (status === 429) return new ProviderError('rate_limit', status, retryAfterSeconds)
  if (status === 401 || status === 403 || status === 404 || code === 'model_not_found') {
    return new ProviderError('provider_configuration', status)
  }
  if (status === 408 || name === 'APIConnectionTimeoutError' || name === 'TimeoutError') return new ProviderError('timeout', status)
  if ((status !== undefined && status >= 500) || name === 'APIConnectionError' ||
    code === 'ECONNRESET' || code === 'ECONNREFUSED' || code === 'ENOTFOUND') {
    return new ProviderError('unavailable', status)
  }
  if (status !== undefined && status >= 400 && status < 500) return new ProviderError('invalid_request', status)
  return new ProviderError('unknown', status)
}
