import { ChevronDown } from "lucide-react";

export function ExceptionCreation({
  copy,
  onAdd,
}: {
  copy: string;
  onAdd: () => void;
}) {
  return (
    <details className="group mt-1 text-meta leading-snug">
      <summary className="flex w-fit cursor-pointer list-none items-center gap-1 rounded-control px-1 py-0.5 font-medium text-ink-3 transition-colors duration-150 hover:bg-hover hover:text-ink-2 [&::-webkit-details-marker]:hidden">
        <ChevronDown
          width={11}
          height={11}
          strokeWidth={2.2}
          aria-hidden="true"
          className="-rotate-90 transition-transform duration-150 group-open:rotate-0"
        />
        Trade exception detail
      </summary>
      <div className="mt-1 pl-4 text-ink-2">
        {copy}{" "}
        <button
          className="text-accent underline underline-offset-2 hover:text-ink"
          onClick={onAdd}
        >
          Add exception
        </button>
      </div>
    </details>
  );
}
