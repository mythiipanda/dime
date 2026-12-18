import { CaretDownIcon } from "@phosphor-icons/react/dist/ssr/CaretDown";

export function ExceptionCreation({
  copy,
  onAdd,
}: {
  copy: string;
  onAdd: () => void;
}) {
  return (
    <details className="group mt-1 text-meta leading-snug">
      <summary className="flex w-fit cursor-pointer list-none items-center gap-1 rounded-control px-1 py-0.5 font-medium text-ink-3 transition-colors duration-150 hover:bg-hover hover:text-ink-2 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent [&::-webkit-details-marker]:hidden">
        <CaretDownIcon
          width={14}
          height={14}
          aria-hidden="true"
          className="-rotate-90 transition-transform duration-150 group-open:rotate-0"
        />
        Trade exception detail
      </summary>
      <div className="mt-1 pl-4 text-ink-2">
        {copy}{" "}
        <button
          type="button"
          className="rounded-sm text-accent-ink underline underline-offset-2 transition-colors hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
          onClick={onAdd}
        >
          Add exception
        </button>
      </div>
    </details>
  );
}
