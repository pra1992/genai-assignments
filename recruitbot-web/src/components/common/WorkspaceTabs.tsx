import { Search, Upload } from "lucide-react";
import { NavLink } from "react-router-dom";

export function WorkspaceTabs() {
  return (
    <nav className="workspace-tabs" aria-label="Workspace">
      <NavLink to="/" end>
        <Search size={17} aria-hidden="true" />
        <span>Candidate Search</span>
      </NavLink>
      <NavLink to="/ingestion">
        <Upload size={17} aria-hidden="true" />
        <span>Resume Ingestion</span>
      </NavLink>
    </nav>
  );
}
