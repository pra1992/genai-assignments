import { searchResumes } from "../lib/api/search.api";
import { useChatStore } from "../lib/stores/chat.store";
import { useSearchStore } from "../lib/stores/search.store";
import { ResultsList } from "../components/features/results/ResultsList";

export function useSearch() {
  async function submitQuery(input: string) {
    const query = input.trim();
    const search = useSearchStore.getState();
    if (!query || search.isSearching) return;

    const { searchType, topK } = search;
    const revision = useChatStore.getState().revision;
    useChatStore.getState().addUserMessage(query);
    search.setSearching(true);
    const start = performance.now();
    try {
      const groups = await searchResumes(query, searchType, topK);
      if (useChatStore.getState().revision !== revision) return;
      search.setResults(groups.flatMap((group) => group.results), query);
      useChatStore.getState().addBotMessage(
        <ResultsList groups={groups} mode={searchType} duration={performance.now() - start} />
      );
    } catch {
      if (useChatStore.getState().revision === revision) {
        useChatStore.getState().addBotMessage("Search failed. Please try again.");
      }
    } finally {
      search.setSearching(false);
    }
  }
  return { submitQuery };
}
