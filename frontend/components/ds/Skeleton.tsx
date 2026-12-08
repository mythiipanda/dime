export function Skeleton({ className = "" }: { className?: string }) {
  return <div className={`animate-pulse rounded-md bg-field ${className}`} aria-hidden="true" />;
}
