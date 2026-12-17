import { searchPipeline, searchResumes } from "../lib/api/search.api";
import { defaultPipelineOptions } from "../lib/api/pipeline.contracts";
import { beginSearchRequest, finishSearchRequest, isCurrentSearchRequest } from "../lib/api/search-request";
import { getSearchErrorRequestId } from "../lib/api/search-error";
import { useChatStore } from "../lib/stores/chat.store";
import { useSearchStore } from "../lib/stores/search.store";
import { ResultsList } from "../components/features/results/ResultsList";
import { PipelineResults } from "../components/features/results/PipelineResults";
import { PipelineSearchError } from "../components/features/results/PipelineSearchError";
import type { SearchMode } from "../types/search.types";

export function useSearch() {
  async function runSearch(query: string, searchType: SearchMode, topK: number) {
    const search = useSearchStore.getState();
    if (search.isSearching && searchType !== "pipeline") return;
    const request = beginSearchRequest();
    const revision = useChatStore.getState().revision;
    useChatStore.getState().addUserMessage(query);
    search.setSearching(true);
    const start = performance.now();
    try {
      if (searchType === "pipeline") {
        const options = { ...defaultPipelineOptions, rerankTopN: Math.max(defaultPipelineOptions.rerankTopN, topK), finalTopK: topK };
        const response = await searchPipeline(query, options, request.signal);
        if (!isCurrentSearchRequest(request) || useChatStore.getState().revision !== revision) return;
        useChatStore.getState().addBotMessage(<PipelineResults response={response} query={query} />);
        return;
      }
      const groups = await searchResumes(query, searchType, topK, request.signal);
      if (!isCurrentSearchRequest(request) || useChatStore.getState().revision !== revision) return;
      search.setResults(groups.flatMap((group) => group.results), query);
      useChatStore.getState().addBotMessage(
        <ResultsList groups={groups} mode={searchType} duration={performance.now() - start} />
      );
    } catch (error) {
      if (isCurrentSearchRequest(request) && useChatStore.getState().revision === revision) {
        useChatStore.getState().addBotMessage(searchType === "pipeline"
          ? <PipelineSearchError mode="Candidate pipeline search" requestId={getSearchErrorRequestId(error)} onRetry={() => void runSearch(query, "pipeline", topK)} />
          : <PipelineSearchError mode={`${searchType === "bm25" ? "BM25 keyword" : searchType === "hybrid" ? "Hybrid" : "Vector"} search`} requestId={getSearchErrorRequestId(error)} onRetry={() => void runSearch(query, searchType, topK)} />);
      }
    } finally {
      if (finishSearchRequest(request)) search.setSearching(false);
    }
  }
  function submitQuery(input: string) {
    const query = input.trim();
    if (!query) return Promise.resolve();
    const { searchType, topK } = useSearchStore.getState();
    return runSearch(query, searchType, topK);
  }
  return { submitQuery };
}
