import { Brain, Cloud, Search, Zap } from "lucide-react";

const suggestions = [
  ["Selenium QA 3 yrs", "Selenium automation engineer 3 years", Search],
  ["Python ML dev", "Python developer with machine learning", Brain],
  ["Java AWS backend", "Java backend developer AWS cloud", Cloud],
  ["Lead QA Cypress", "Lead QA engineer with Cypress and CI/CD", Zap]
] as const;

export function SuggestionChips({ onSubmit, disabled }: { onSubmit: (query: string) => void; disabled: boolean }) {
  return (
    <div className="suggestion-chips" aria-label="Suggested searches">
      {suggestions.map(([label, query, Icon]) => (
        <button key={query} type="button" disabled={disabled} onClick={() => onSubmit(query)}><Icon size={14} aria-hidden="true" /> {label}</button>
      ))}
    </div>
  );
}
