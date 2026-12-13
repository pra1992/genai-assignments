import { motion } from "framer-motion";
import { Slider } from "../../ui/slider";
import { useHybridWeights } from "../../../hooks/use-hybrid-weights";

export function HybridWeightPanel() {
  const { bm25Weight, vectorWeight, handleBm25Change, handleVectorChange, applyPreset } = useHybridWeights();
  return (
    <motion.section
      className="weight-panel"
      initial={{ height: 0, opacity: 0 }}
      animate={{ height: "auto", opacity: 1 }}
      exit={{ height: 0, opacity: 0 }}
    >
      <h2 className="sidebar-label">Search Weights</h2>
      <p className="weight-unavailable">Weight settings are unavailable: the current backend does not support weighted hybrid search.</p>
      <div className="weight-row">
        <div><span>BM25</span><span>{bm25Weight}%</span></div>
        <Slider disabled aria-label="BM25 weight" value={[bm25Weight]} onValueChange={([value]) => handleBm25Change(value)} />
      </div>
      <div className="weight-row">
        <div><span>Vector</span><span>{vectorWeight}%</span></div>
        <Slider disabled aria-label="Vector weight" value={[vectorWeight]} onValueChange={([value]) => handleVectorChange(value)} />
      </div>
      <div className="weight-presets" aria-label="Weight presets">
        {[[50, 50], [70, 30], [30, 70]].map(([bm25, vector]) => (
          <button key={bm25} type="button" disabled onClick={() => applyPreset(bm25, vector)}>{bm25}/{vector}</button>
        ))}
      </div>
    </motion.section>
  );
}
