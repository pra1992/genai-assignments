import { ResumeUploadCard } from "../components/ResumeUploadCard";
import { Link } from "react-router-dom";

export function IngestionPage() {
  return (
    <main className="app-shell">
      <Link className="ingestion-home" to="/">Candidate search</Link>
      <div className="ambient ambient-one" />
      <div className="ambient ambient-two" />
      <ResumeUploadCard />
    </main>
  );
}
