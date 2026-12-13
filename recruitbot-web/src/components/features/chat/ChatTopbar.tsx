import { useSearchStore } from "../../../lib/stores/search.store";

const labels = {
  vector: ["Vector Search", "Semantic similarity"],
  bm25: ["BM25 Keyword", "Keyword matching"],
  hybrid: ["Hybrid", "Combined search"]
} as const;

export function ChatTopbar() {
  const mode = useSearchStore((state) => state.searchType);
  const [name, description] = labels[mode];
  return (
    <header className="chat-topbar">
      <div className="topbar-brand"><span className="topbar-avatar" aria-hidden="true">R</span><div><strong>RecruitBot</strong><small>{name} · {description}</small></div></div>
      <span className={`chat-mode chat-mode-${mode}`}>{name}</span>
    </header>
  );
}
