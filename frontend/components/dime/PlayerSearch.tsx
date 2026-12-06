"use client";

import { useEffect, useRef, useState } from "react";
import { apiPath } from "@/lib/api";
import { BACKEND } from "@/lib/chat";

export type ResolvedPlayer = { id: number; full_name: string; is_active?: boolean };

export default function PlayerSearch({ id, label, onPick, disabled, wide, placeholder }: {
  id: string;
  label?: string;
  onPick: (player: ResolvedPlayer) => void;
  disabled?: boolean;
  wide?: boolean;
  placeholder?: string;
}) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<ResolvedPlayer[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  const search = (value: string) => {
    setQuery(value);
    if (timer.current) clearTimeout(timer.current);
    setActive(0);
    if (value.trim().length < 2) { setResults([]); setOpen(false); return; }
    timer.current = setTimeout(() => {
      fetch(`${BACKEND}${apiPath(`/resolve?q=${encodeURIComponent(value.trim())}`)}`)
        .then(response => response.json())
        .then(value => { setResults((value?.rows?.players ?? []).slice(0, 8)); setActive(0); setOpen(true); })
        .catch(() => setResults([]));
    }, 250);
  };
  const pick = (player: ResolvedPlayer) => {
    onPick(player);
    setQuery("");
    setResults([]);
    setOpen(false);
  };
  return (
    <div className={`grid gap-1 ${wide ? "w-full" : ""}`}>
      {label ? <label htmlFor={id} className="text-meta font-bold text-ink">{label}</label> : null}
      <div className="relative">
        <input
          id={id}
          type="search"
          value={query}
          disabled={disabled}
          onChange={event => search(event.target.value)}
          onFocus={() => results.length && setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 150)}
          onKeyDown={event => {
            if (!open || results.length === 0) return;
            if (event.key === "ArrowDown") {
              event.preventDefault();
              setActive(current => (current + 1) % results.length);
            } else if (event.key === "ArrowUp") {
              event.preventDefault();
              setActive(current => (current - 1 + results.length) % results.length);
            } else if (event.key === "Enter") {
              event.preventDefault();
              pick(results[active] ?? results[0]);
            } else if (event.key === "Escape") {
              event.preventDefault();
              setOpen(false);
            }
          }}
          role="combobox"
          aria-expanded={open}
          aria-controls={`${id}-results`}
          aria-activedescendant={open && results.length ? `${id}-result-${active}` : undefined}
          placeholder={placeholder ?? "Search a player…"}
          aria-label={label ?? "Search players"}
          className="ds-field w-full"
        />
        {open && results.length > 0 && (
          <ul id={`${id}-results`} role="listbox" className="absolute left-0 right-0 top-11 z-10 max-h-64 overflow-auto rounded-2xl border border-line-strong bg-surface p-1 shadow-overlay">
            {results.map((player, index) => (
              <li key={player.id}>
                <button id={`${id}-result-${index}`} type="button" role="option" aria-selected={index === active} className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-ui [@media(pointer:coarse)]:min-h-[44px] ${index === active ? "bg-inset" : "hover:bg-inset"}`} onMouseMove={() => setActive(index)} onMouseDown={event => event.preventDefault()} onClick={() => pick(player)}>
                  <span>{player.full_name}</span>
                  {player.is_active === false && <span className="text-meta text-ink-2">retired</span>}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
