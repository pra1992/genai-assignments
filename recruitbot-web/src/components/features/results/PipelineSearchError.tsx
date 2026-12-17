import { useSearchStore } from "../../../lib/stores/search.store";

export function PipelineSearchError({ onRetry, requestId, mode }: {
  onRetry: () => void;
  requestId?: string;
  mode: string;
}) {
  const isSearching = useSearchStore((state) => state.isSearching);
  return (
    <div className="feedback-error" role="alert">
      <p>{mode} failed, timed out, or returned invalid data. Check backend access, then retry.</p>
      {requestId && <p>Request ID: {requestId}</p>}
      <button type="button" className="candidate-retry" onClick={onRetry} disabled={isSearching}>Retry search</button>
    </div>
  );
}
