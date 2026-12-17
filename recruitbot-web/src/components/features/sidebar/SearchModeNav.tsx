import { Braces, Check, Combine, ListFilter, Search } from "lucide-react";
import type { SearchMode } from "../../../types/search.types";

const modes = [
  { value: "vector", name: "Vector Search", description: "Search by meaning", Icon: Search },
  { value: "bm25", name: "BM25 Keyword", description: "Match keywords", Icon: Braces },
  { value: "hybrid", name: "Hybrid", description: "Separate keyword and vector lists", Icon: Combine },
  { value: "pipeline", name: "Candidate pipeline", description: "Complete candidate search", Icon: ListFilter }
] as const;

interface SearchModeNavProps {
  activeMode: SearchMode;
  onChange: (mode: SearchMode) => void;
}

export function SearchModeNav({ activeMode, onChange }: SearchModeNavProps) {
  return (
    <div className="search-modes" role="group" aria-label="Search mode">
      {modes.map(({ value, name, description, Icon }) => (
        <button
          key={value}
          type="button"
          className={`search-mode${activeMode === value ? " is-active" : ""}`}
          aria-pressed={activeMode === value}
          onClick={() => onChange(value)}
        >
          <Icon size={18} aria-hidden="true" />
          <span><strong>{name}</strong><small>{description}</small></span>
          {activeMode === value && <Check size={16} aria-hidden="true" />}
        </button>
      ))}
    </div>
  );
}
