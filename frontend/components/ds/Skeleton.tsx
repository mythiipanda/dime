export function Skeleton({ className = "" }: { className?: string }) {
  return <div className={`rounded-md bg-field ${className}`} aria-hidden="true" />;
}
