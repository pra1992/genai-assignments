let current: AbortController | null = null;

export function beginSearchRequest() {
  current?.abort();
  current = new AbortController();
  return current;
}

export function isCurrentSearchRequest(controller: AbortController) {
  return current === controller && !controller.signal.aborted;
}

export function finishSearchRequest(controller: AbortController) {
  if (current !== controller) return false;
  current = null;
  return true;
}

export function cancelSearchRequest() {
  current?.abort();
  current = null;
}
