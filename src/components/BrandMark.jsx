/** Signe de marque StudyAI : carnet ouvert, encre sur papier. */
export function BrandMark({ className = 'h-5 w-5 shrink-0 text-accent' }) {
  return (
    <svg
      viewBox="0 0 20 20"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="3.75" y="2.25" width="12.5" height="15.5" rx="1.5" />
      <path d="M7 2.25v15.5" />
    </svg>
  );
}
