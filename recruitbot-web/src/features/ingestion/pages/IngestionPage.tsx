import { ResumeUploadCard } from "../components/ResumeUploadCard";
import { BrandAvatar } from "../../../components/common/BrandAvatar";
import { WorkspaceTabs } from "../../../components/common/WorkspaceTabs";

export function IngestionPage() {
  return (
    <main className="app-shell">
      <WorkspaceTabs />
      <div className="ambient ambient-one" />
      <div className="ambient ambient-two" />
      <div className="ingestion-content">
        <BrandAvatar />
        <ResumeUploadCard />
      </div>
    </main>
  );
}
