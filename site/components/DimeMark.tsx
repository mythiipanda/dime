export function DimeMark({ className = "size-5" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <rect
        x="2"
        y="2"
        width="20"
        height="20"
        rx="6"
        stroke="currentColor"
        strokeWidth="1.75"
      />
      <circle cx="12" cy="12" r="4.5" stroke="currentColor" strokeWidth="1.75" />
      <line x1="2.5" y1="12" x2="7.5" y2="12" stroke="currentColor" strokeWidth="1.75" />
      <line x1="16.5" y1="12" x2="21.5" y2="12" stroke="currentColor" strokeWidth="1.75" />
    </svg>
  );
}
