import type { ReactNode } from "react";
import { Link } from "react-router-dom";

export function AppShell({ children }: { children: ReactNode }) {
  return (
    <div className="retrieval-shell">
      <aside className="retrieval-sidebar" aria-label="Navigation">
        <strong>RecruitBot</strong>
        <nav>
          <Link to="/">Candidate search</Link>
          <Link to="/ingestion">Resume ingestion</Link>
        </nav>
      </aside>
      <main className="retrieval-main">{children}</main>
    </div>
  );
}
