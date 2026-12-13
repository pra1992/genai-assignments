import { useSearchStore } from "../lib/stores/search.store";

export function useHybridWeights() {
  const { bm25Weight, vectorWeight, setWeights } = useSearchStore();
  return {
    bm25Weight,
    vectorWeight,
    handleBm25Change: (value: number) => setWeights(value, 100 - value),
    handleVectorChange: (value: number) => setWeights(100 - value, value),
    applyPreset: (bm25: number, vector: number) => setWeights(bm25, vector)
  };
}
