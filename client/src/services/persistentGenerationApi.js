const base = '/api/v1/persistent-generation';
const pendingKey = 'persistent-generation-pending-operation';

export class PersistentApiError extends Error {
  constructor({ code, message, retryable = false, correlationId, executionId, status, retryAfter }) {
    super(message);
    this.code = code;
    this.retryable = retryable;
    this.correlationId = correlationId;
    this.executionId = executionId;
    this.status = status;
    this.retryAfter = retryAfter;
  }
}

function path(id) {
  return encodeURIComponent(id);
}

function pagination(cursor) {
  return cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
}

async function request(url, { method = 'GET', body, key, signal } = {}) {
  let response;
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal?.aborted) controller.abort();
  else signal?.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(abort, 180000);
  try {
    response = await fetch(`${base}${url}`, {
      method, signal: controller.signal,
      headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(key ? { 'Idempotency-Key': key } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {})
    });
  } catch {
    throw new PersistentApiError({ code: 'NETWORK_ERROR', message: 'The backend could not be reached. The operation may still be processing.', retryable: true });
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }
  let data;
  try {
    data = await response.json();
  } catch {
    throw new PersistentApiError({ code: 'INVALID_RESPONSE', message: 'The backend returned an unreadable response. Check the operation status before retrying.', retryable: true, status: response.status });
  }
  if (!response.ok) {
    const error = data?.error || {};
    const fallback = response.status === 401 || response.status === 403 ? 'Access is not permitted.' :
      response.status === 404 ? 'The requested item is unavailable.' :
        response.status === 413 ? 'The request is too large.' :
          response.status === 429 ? 'Too many requests. Wait before retrying.' : 'The backend request failed.';
    throw new PersistentApiError({
      code: error.code || 'REQUEST_FAILED', message: error.message || fallback,
      retryable: error.retryable === true, correlationId: error.correlationId || response.headers.get('X-Correlation-ID'),
      executionId: error.executionId, status: response.status, retryAfter: response.headers.get('Retry-After')
    });
  }
  return data;
}

export function readPendingOperation() {
  try {
    const value = sessionStorage.getItem(pendingKey);
    if (!value) return null;
    const operation = JSON.parse(value);
    if (!operation || !['generation', 'review'].includes(operation.kind) ||
        typeof operation.key !== 'string' || typeof operation.conversationId !== 'string' ||
        !operation.body || typeof operation.body !== 'object' || Array.isArray(operation.body) ||
        (operation.kind === 'review' && (typeof operation.executionId !== 'string' || typeof operation.caseRecordId !== 'string'))) {
      throw new Error('Invalid saved operation');
    }
    return operation;
  } catch {
    throw new PersistentApiError({ code: 'LOCAL_STORAGE_UNAVAILABLE', message: 'Pending-request recovery is unavailable or unreadable. Check operation history before clearing browser session storage.' });
  }
}

export function savePendingOperation(operation) {
  try {
    sessionStorage.setItem(pendingKey, JSON.stringify(operation));
  } catch {
    throw new PersistentApiError({ code: 'LOCAL_STORAGE_UNAVAILABLE', message: 'Cannot save safe-retry information in this browser tab. The request was not sent.' });
  }
}

export function clearPendingOperation() {
  try {
    sessionStorage.removeItem(pendingKey);
  } catch {
    throw new PersistentApiError({ code: 'LOCAL_STORAGE_UNAVAILABLE', message: 'The operation finished, but its local retry information could not be cleared.' });
  }
}

export const persistentGenerationApi = {
  listConversations: cursor => request(`/conversations${pagination(cursor)}`),
  createConversation: body => request('/conversations', { method: 'POST', body }),
  getConversation: (conversationId, cursor) => request(`/conversations/${path(conversationId)}${pagination(cursor)}`),
  listExecutions: (conversationId, cursor) => request(`/conversations/${path(conversationId)}/executions${pagination(cursor)}`),
  getExecution: (conversationId, executionId, cursor, signal) =>
    request(`/conversations/${path(conversationId)}/executions/${path(executionId)}${pagination(cursor)}`, { signal }),
  generate: (conversationId, body, key) =>
    request(`/conversations/${path(conversationId)}/executions`, { method: 'POST', body, key }),
  review: (conversationId, executionId, caseRecordId, body, key) =>
    request(`/conversations/${path(conversationId)}/executions/${path(executionId)}/cases/${path(caseRecordId)}/reviews`,
      { method: 'POST', body, key })
};
