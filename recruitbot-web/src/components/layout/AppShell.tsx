import type { ReactNode } from "react";
import { Sidebar } from "./Sidebar";

export function AppShell({ children }: { children: ReactNode }) {
  return (
    <div className="retrieval-shell">
      <Sidebar />
      <main className="retrieval-main">{children}</main>
    </div>
  );
}
