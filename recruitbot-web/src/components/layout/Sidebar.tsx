import { AnimatePresence } from "framer-motion";
import { BrandAvatar } from "../common/BrandAvatar";
import { SearchModeNav } from "../features/sidebar/SearchModeNav";
import { HybridWeightPanel } from "../features/sidebar/HybridWeightPanel";
import { ResultsLimitSelect } from "../features/sidebar/ResultsLimitSelect";
import { ClearChatButton } from "../features/sidebar/ClearChatButton";
import { PipelineReadiness } from "../features/sidebar/PipelineReadiness";
import { useSearchStore } from "../../lib/stores/search.store";
import { Menu, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";

export function Sidebar() {
  const { searchType, setSearchType } = useSearchStore();
  const [mobileOpen, setMobileOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!mobileOpen) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setMobileOpen(false);
        triggerRef.current?.focus();
      }
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [mobileOpen]);

  return (
    <aside className="retrieval-sidebar" aria-label="Search controls">
      <div className="sidebar-mobile-header">
        <BrandAvatar />
        <button
          ref={triggerRef}
          className="sidebar-menu-button"
          type="button"
          aria-label={mobileOpen ? "Close search controls" : "Open search controls"}
          aria-expanded={mobileOpen}
          aria-controls="sidebar-controls"
          onClick={() => setMobileOpen((open) => !open)}
        >
          {mobileOpen ? <X size={20} aria-hidden="true" /> : <Menu size={20} aria-hidden="true" />}
        </button>
      </div>
      <div id="sidebar-controls" className={`sidebar-panel${mobileOpen ? " is-open" : ""}`}>
        <div className="sidebar-desktop-brand"><BrandAvatar /></div>
        <h2 className="sidebar-label">Search mode</h2>
        <SearchModeNav activeMode={searchType} onChange={setSearchType} />
        {searchType === "pipeline" && <PipelineReadiness />}
        <AnimatePresence>{searchType === "hybrid" && <HybridWeightPanel />}</AnimatePresence>
        <h2 className="sidebar-label">Results limit</h2>
        <ResultsLimitSelect />
        <ClearChatButton />
        <footer className="sidebar-footer">RecruitBot v2.0</footer>
      </div>
    </aside>
  );
}
