type DataStateProps = {
  tone: "error" | "absent";
  label: string;
  detail?: string;
  className?: string;
};

export function DataState({ tone, label, detail, className = "" }: DataStateProps) {
  return (
    <div role={tone === "error" ? "alert" : undefined} className={`py-3 ${className}`}>
      <p className={`text-ui font-bold ${tone === "error" ? "text-red" : "text-ink-2"}`}>{label}</p>
      {detail ? <p className="mt-0.5 text-meta text-ink-3">{detail}</p> : null}
    </div>
  );
}
