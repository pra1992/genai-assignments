import { useEffect, useRef, type FormEvent, type KeyboardEvent } from "react";
import { Send } from "lucide-react";
import { useSearchStore } from "../../../lib/stores/search.store";

export function ChatInputBar({ query, setQuery, onSubmit }: {
  query: string;
  setQuery: (query: string) => void;
  onSubmit: (query: string) => void;
}) {
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const isSearching = useSearchStore((state) => state.isSearching);
  const pipelineSelected = useSearchStore((state) => state.searchType === "pipeline");
  useEffect(() => {
    if (!query && inputRef.current) inputRef.current.style.height = "";
  }, [query]);
  const submit = () => {
    if (!query.trim() || (isSearching && !pipelineSelected)) return;
    onSubmit(query.trim());
  };
  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      submit();
    }
  };
  const handleSubmit = (event: FormEvent) => { event.preventDefault(); submit(); };
  return (
    <form className="chat-input-bar" onSubmit={handleSubmit}>
      <div className="chat-input-row">
        <textarea
          ref={inputRef}
          aria-label="Search candidates"
          rows={1}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={handleKeyDown}
          onInput={(event) => {
            const input = event.currentTarget;
            input.style.height = "auto";
            input.style.height = `${Math.min(input.scrollHeight, 144)}px`;
          }}
          placeholder="Describe a candidate..."
        />
        <button type="submit" disabled={!query.trim() || (isSearching && !pipelineSelected)} aria-label="Send"><Send size={18} /></button>
      </div>
      <small>Press Enter to search · Shift+Enter for new line</small>
    </form>
  );
}
