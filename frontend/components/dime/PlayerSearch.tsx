"use client";

import { useEffect, useRef, useState } from "react";
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
  ComboboxTrigger,
} from "@/components/motion/combobox";
import { apiPath } from "@/lib/api";
import { BACKEND } from "@/lib/chat";

export type ResolvedPlayer = { id: number; full_name: string; is_active?: boolean };

const serverSideFilter = () => true;

export default function PlayerSearch({ id, label, onPick, disabled, wide, placeholder }: {
  id: string;
  label?: string;
  onPick: (player: ResolvedPlayer) => void;
  disabled?: boolean;
  wide?: boolean;
  placeholder?: string;
}) {
  const [results, setResults] = useState<ResolvedPlayer[]>([]);
  const resultsRef = useRef<ResolvedPlayer[]>([]);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  const search = (value: string) => {
    if (timer.current) clearTimeout(timer.current);
    if (value.trim().length < 2) { resultsRef.current = []; setResults([]); return; }
    timer.current = setTimeout(() => {
      fetch(`${BACKEND}${apiPath(`/resolve?q=${encodeURIComponent(value.trim())}`)}`)
        .then(response => response.json())
        .then(payload => {
          const rows = (payload?.rows?.players ?? []).slice(0, 8) as ResolvedPlayer[];
          resultsRef.current = rows;
          setResults(rows);
        })
        .catch(() => { resultsRef.current = []; setResults([]); });
    }, 250);
  };
  const pick = (value: string) => {
    const player = resultsRef.current.find(candidate => String(candidate.id) === value);
    if (player) onPick(player);
  };
  return (
    <div className={`grid gap-1 ${wide ? "w-full" : ""}`}>
      {label ? <label htmlFor={id} className="text-meta font-bold text-ink">{label}</label> : null}
      <Combobox
        value=""
        onValueChange={pick}
        onQueryChange={search}
        filter={serverSideFilter}
        disabled={disabled}
        labels={{ inputPlaceholder: placeholder ?? "Search a player…", inputLabel: label ?? "Search players", empty: "No players found." }}
      >
        <ComboboxTrigger className="rounded-2xl border-line bg-field shadow-inset-field">
          <ComboboxInput id={id} aria-label={label ?? "Search players"} placeholder={placeholder ?? "Search a player…"} />
        </ComboboxTrigger>
        <ComboboxContent>
          <ComboboxList ariaLabel={label ?? "Search players"}>
            {results.map(player => (
              <ComboboxItem key={player.id} value={String(player.id)} textValue={player.full_name}>
                <span className="flex w-full items-center justify-between gap-2">
                  <span className="truncate">{player.full_name}</span>
                  {player.is_active === false && <span className="shrink-0 text-meta text-ink-2">retired</span>}
                </span>
              </ComboboxItem>
            ))}
            <ComboboxEmpty>No players found.</ComboboxEmpty>
          </ComboboxList>
        </ComboboxContent>
      </Combobox>
    </div>
  );
}
