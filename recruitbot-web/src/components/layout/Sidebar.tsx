import { AnimatePresence } from "framer-motion";
import { Link } from "react-router-dom";
import { BrandAvatar } from "../common/BrandAvatar";
import { SearchModeNav } from "../features/sidebar/SearchModeNav";
import { HybridWeightPanel } from "../features/sidebar/HybridWeightPanel";
import { ResultsLimitSelect } from "../features/sidebar/ResultsLimitSelect";
import { ClearChatButton } from "../features/sidebar/ClearChatButton";
import { useSearchStore } from "../../lib/stores/search.store";

export function Sidebar() {
  const { searchType, setSearchType } = useSearchStore();
  return (
    <aside className="retrieval-sidebar" aria-label="Search controls">
      <BrandAvatar />
      <nav className="sidebar-navigation">
        <Link to="/">Candidate search</Link>
        <Link to="/ingestion">Resume ingestion</Link>
      </nav>
      <h2 className="sidebar-label">Search mode</h2>
      <SearchModeNav activeMode={searchType} onChange={setSearchType} />
      <AnimatePresence>{searchType === "hybrid" && <HybridWeightPanel />}</AnimatePresence>
      <h2 className="sidebar-label">Results limit</h2>
      <ResultsLimitSelect />
      <ClearChatButton />
      <footer className="sidebar-footer">RecruitBot v2.0</footer>
    </aside>
  );
}
