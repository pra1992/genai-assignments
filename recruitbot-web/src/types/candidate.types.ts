export interface CandidateProfile {
  resumeId: string;
  name: string | null;
  role: string | null;
  company: string | null;
  email: string | null;
  phone: string | null;
  location: string | null;
  education: string | null;
  totalExperience: number | null;
  relevantExperience: number | null;
  skills: string[];
  jobTitles: string[];
  experienceSummary: string | null;
}
