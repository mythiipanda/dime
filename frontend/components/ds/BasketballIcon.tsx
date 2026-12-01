export function BasketballIcon({ size = 17, className }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} strokeWidth={2} viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" color="currentColor" className={className} aria-hidden="true">
      <circle cx="12" cy="12" r="9" stroke="currentColor" />
      <path d="M12 3v18M3 12h18" stroke="currentColor" strokeLinecap="round" />
    </svg>
  );
}
