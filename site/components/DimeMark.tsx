export function DimeMark({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      strokeWidth={2}
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="9" stroke="currentColor" />
      <path d="M12 3v18M3 12h18" stroke="currentColor" strokeLinecap="round" />
    </svg>
  );
}
