export function BrandAvatar() {
  return (
    <div className="sidebar-brand">
      <span className="brand-logo">
        <img src={`${import.meta.env.BASE_URL}expleo-logo.png`} alt="Expleo" />
      </span>
      <div>
        <strong>RecruitBot</strong>
        <span className="brand-status">Talent search workspace</span>
      </div>
    </div>
  );
}
