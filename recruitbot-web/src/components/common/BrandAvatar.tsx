import { StatusDot } from "./StatusDot";

export function BrandAvatar() {
  return (
    <div className="sidebar-brand">
      <svg width="40" height="40" viewBox="0 0 40 40" aria-hidden="true">
        <defs>
          <linearGradient id="brand-gradient" x1="0" y1="0" x2="1" y2="1">
            <stop stopColor="#6366f1" />
            <stop offset="1" stopColor="#ec4899" />
          </linearGradient>
        </defs>
        <circle cx="20" cy="20" r="20" fill="url(#brand-gradient)" />
        <text x="20" y="26" textAnchor="middle" fill="white" fontSize="18" fontWeight="bold">R</text>
      </svg>
      <div>
        <strong>RecruitBot</strong>
        <span className="brand-status"><StatusDot /> Online</span>
      </div>
    </div>
  );
}
