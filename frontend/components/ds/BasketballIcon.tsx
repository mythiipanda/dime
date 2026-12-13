export function BasketballIcon({ size = 17, className }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" xmlns="http://www.w3.org/2000/svg" className={className} aria-hidden="true">
      <circle cx="12" cy="12" r="8.6" />
      <path d="M3.5 12h17" />
      <path d="M12 3.5c3.1 2.9 3.1 14.1 0 17" />
      <path d="M5.9 5.9c2.9 2.5 2.9 9.7 0 12.2" />
      <path d="M18.1 5.9c-2.9 2.5-2.9 9.7 0 12.2" />
    </svg>
  );
}
