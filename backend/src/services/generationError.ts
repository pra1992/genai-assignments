import { ApiErrorCode } from '../schemas'

export class GenerationError extends Error {
  constructor(
    readonly status: number,
    readonly code: ApiErrorCode,
    message: string,
    readonly retryAfterSeconds?: number
  ) {
    super(message)
  }
}
