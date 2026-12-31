"use client";

import { useRef, useState, type ReactNode } from "react";
import { MagnifyingGlassIcon } from "@phosphor-icons/react";
import { Button } from "@/components/ds/Button";
import { TextField } from "@/components/ds/TextField";
import { folded } from "@/lib/table-analysis";

type Props<T> = {
  items: T[];
  label: string;
  searchText: (item: T) => string;
  children: (matches: T[]) => ReactNode;
};

export function SearchableList<T>({ items, label, searchText, children }: Props<T>) {
  const [search, setSearch] = useState("");
  const field = useRef<HTMLInputElement>(null);
  const terms = folded(search).split(/\s+/).filter(Boolean);
  const matches = !terms.length ? items : items.filter(item => {
    const value = folded(searchText(item));
    return terms.every(term => value.includes(term));
  });

  if (items.length <= 5 && !search) return children(items);
  return <div className="grid min-w-0 gap-4">
    <div className="flex min-w-0 items-center justify-between gap-3">
      <label className="relative min-w-0 flex-1 sm:max-w-sm">
        <MagnifyingGlassIcon size={16} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-ink-2" aria-hidden="true" />
        <TextField ref={field} className="pl-8" type="search" aria-label={label} placeholder={label}
          value={search} onChange={event => setSearch(event.target.value)} onKeyDown={event => {
            if (event.key === "Escape" && search) {
              event.preventDefault();
              setSearch("");
            }
          }} />
      </label>
      <span role="status" className="shrink-0 text-meta tabular-nums text-ink-2">
        {terms.length ? `${matches.length} of ${items.length}` : `${items.length} items`}
      </span>
    </div>
    {matches.length ? children(matches) :
      <div className="grid justify-items-center gap-3 border-y border-line py-8">
        <p className="text-ui font-medium">No matches</p>
        <Button size="sm" onClick={() => { setSearch(""); field.current?.focus(); }}>Clear search</Button>
      </div>}
  </div>;
}
