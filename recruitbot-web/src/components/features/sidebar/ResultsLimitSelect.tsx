import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../ui/select";
import { useSearchStore } from "../../../lib/stores/search.store";

export function ResultsLimitSelect() {
  const { topK, setTopK } = useSearchStore();
  return (
    <div className="results-limit">
      <span>Show top</span>
      <Select value={String(topK)} onValueChange={(value) => setTopK(Number(value))}>
        <SelectTrigger aria-label="Results limit"><SelectValue /></SelectTrigger>
        <SelectContent>
          {[3, 5, 10, 20].map((value) => <SelectItem key={value} value={String(value)}>{value}</SelectItem>)}
        </SelectContent>
      </Select>
      <span>results</span>
    </div>
  );
}
