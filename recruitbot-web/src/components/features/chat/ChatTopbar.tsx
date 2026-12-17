import { useSearchStore } from "../../../lib/stores/search.store";
import { WorkspaceTabs } from "../../common/WorkspaceTabs";

const labels = {
  vector: ["Vector Search", "Semantic similarity"],
  bm25: ["BM25 Keyword", "Keyword matching"],
  hybrid: ["Hybrid", "Separate keyword and vector lists"],
  pipeline: ["Candidate pipeline", "End-to-end search"]
} as const;

export function ChatTopbar() {
  const mode = useSearchStore((state) => state.searchType);
  const [name, description] = labels[mode];
  return (
    <header className="chat-topbar">
      <div className="topbar-brand"><span className="topbar-avatar" aria-hidden="true">R</span><div><strong>RecruitBot</strong><small>{name} · {description}</small></div></div>
      <WorkspaceTabs />
    </header>
  );
}
