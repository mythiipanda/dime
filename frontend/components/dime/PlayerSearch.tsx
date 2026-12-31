"use client";

import { CheckIcon, MagnifyingGlassIcon } from "@phosphor-icons/react";
import { motion, useReducedMotion } from "motion/react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
  ComboboxStatus,
} from "@ui-sdk/react/combobox";
import { apiPath } from "@/lib/api";
import { BACKEND } from "@/lib/chat";
import { EASE_OUT, SPRING_LAYOUT, SPRING_MORPH } from "@/lib/ease";
import { useTouchCapable } from "@/lib/hooks/use-touch-capable";
import { cn } from "@/lib/utils";

export type ResolvedPlayer = { id: number; full_name: string; is_active?: boolean };

export default function PlayerSearch({ id, label, inputLabel, onPick, disabled, wide, placeholder, triggerClassName, inputClassName, leading, hideSearchIcon }: {
  id: string;
  label?: string;
  inputLabel?: string;
  onPick: (player: ResolvedPlayer) => void;
  disabled?: boolean;
  wide?: boolean;
  placeholder?: string;
  triggerClassName?: string;
  inputClassName?: string;
  leading?: ReactNode;
  hideSearchIcon?: boolean;
}) {
  const [results, setResults] = useState<ResolvedPlayer[]>([]);
  const resultsRef = useRef<ResolvedPlayer[]>([]);
  const requestRef = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<"idle" | "loading" | "error">("idle");
  const reduce = useReducedMotion() ?? false;
  const canTouch = useTouchCapable();
  const activeLayoutId = useId();
  const triggerRef = useRef<HTMLDivElement | null>(null);
  const [anchorEl, setAnchorEl] = useState<HTMLDivElement | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  const search = (value: string) => {
    if (timer.current) clearTimeout(timer.current);
    if (value.trim().length < 2) {
      requestRef.current += 1;
      resultsRef.current = [];
      setResults([]);
      setStatus("idle");
      setOpen(false);
      return;
    }
    const request = ++requestRef.current;
    setStatus("loading");
    setOpen(true);
    timer.current = setTimeout(() => {
      fetch(`${BACKEND}${apiPath(`/resolve?q=${encodeURIComponent(value.trim())}`)}`)
        .then(response => {
          if (!response.ok) throw new Error("player search failed");
          return response.json();
        })
        .then(payload => {
          if (request !== requestRef.current) return;
          if (!payload || !Array.isArray(payload.rows?.players)) throw new Error("player search returned an unexpected result");
          const rows = payload.rows.players.slice(0, 8) as ResolvedPlayer[];
          resultsRef.current = rows;
          setResults(rows);
          setStatus("idle");
        })
        .catch(() => {
          if (request !== requestRef.current) return;
          resultsRef.current = [];
          setResults([]);
          setStatus("error");
        });
    }, 250);
  };
  const pick = (value: string | null) => {
    if (value === null) return;
    const player = resultsRef.current.find(candidate => String(candidate.id) === value);
    if (!player) return;
    requestRef.current += 1;
    if (timer.current) clearTimeout(timer.current);
    resultsRef.current = [];
    setResults([]);
    setStatus("idle");
    setOpen(false);
    setQuery("");
    onPick(player);
  };
  const statusMessage = status === "loading" ? "Searching…" : status === "error" ? "Player search is unavailable." : null;
  const emptyMessage = query.trim().length >= 2 && status === "idle" ? "No players found." : null;
  return (
    <div className={`grid gap-1 ${wide ? "w-full" : ""}`}>
      {label ? <label htmlFor={id} className="text-meta font-bold text-ink">{label}</label> : null}
      <Combobox
        value={null}
        query={query}
        open={open}
        status={status}
        onValueChange={pick}
        onOpenChange={(nextOpen, details) => {
          if (nextOpen && query.trim().length < 2) {
            details.cancel();
            return;
          }
          setOpen(nextOpen);
        }}
        onQueryChange={(nextQuery, details) => {
          if (details.reason === "item-press") return;
          setQuery(nextQuery);
          if (details.reason === "input-change" && !details.composing) search(nextQuery);
          else if (!nextQuery.trim()) {
            requestRef.current += 1;
            resultsRef.current = [];
            setResults([]);
            setStatus("idle");
            setOpen(false);
          }
        }}
        filter={false}
        autoHighlight="always"
        disabled={disabled}
      >
        <div
          ref={element => { triggerRef.current = element; setAnchorEl(element); }}
          onPointerDown={event => {
            if (disabled || event.target instanceof HTMLInputElement) return;
            event.preventDefault();
            triggerRef.current?.querySelector("input")?.focus({ preventScroll: true });
          }}
          className={cn(
            "relative z-20 flex h-10 w-full min-w-52 cursor-text items-center justify-between gap-3 rounded-control border border-line bg-field px-4 text-sm text-ink shadow-inset-field transition-[border-color] hover:border-(--color-line-strong)",
            "focus-within:outline focus-within:outline-2 focus-within:outline-accent-ink",
            disabled && "pointer-events-none opacity-50",
            triggerClassName,
          )}
        >
          <span className="flex min-w-0 flex-1 items-center gap-2 text-left">
            {leading}
            {!hideSearchIcon && <MagnifyingGlassIcon aria-hidden className="size-4 shrink-0 text-ink-2" />}
            <ComboboxInput
              id={id}
              aria-label={label ?? inputLabel ?? "Search players"}
              placeholder={placeholder ?? "Search a player…"}
              className={cn(
                "h-10 min-w-0 flex-1 bg-transparent text-ink outline-none placeholder:text-ink-2 disabled:cursor-not-allowed",
                "text-[length:var(--combobox-input-size,--theme(--text-sm,inherit))]/[--theme(--text-sm--line-height,inherit)]",
                "any-pointer-coarse:[--combobox-input-size:max(16px,--theme(--text-base,1rem))]",
                canTouch && "[--combobox-input-size:max(16px,--theme(--text-base,1rem))]",
                inputClassName,
              )}
            />
          </span>
        </div>
        <ComboboxContent
          sideOffset={6}
          anchor={anchorEl}
          keepMounted
          className="z-[9999] w-(--anchor-width) overflow-hidden rounded-card border border-line bg-surface text-ink outline-none will-change-[clip-path,transform]"
          render={(props, state) => (
            <motion.div
              {...props}
              initial={false}
              animate={{
                clipPath: state.open ? "inset(0% 0% 0% 0% round 16px)" : "inset(0% 0% 100% 0% round 16px)",
                opacity: state.open ? 1 : 0,
              }}
              transition={reduce ? { duration: 0 } : SPRING_MORPH}
            />
          )}
        >
          <ComboboxStatus className={cn("block px-3 pb-1 pt-2 text-meta text-ink-3", !statusMessage && "hidden")}>{statusMessage}</ComboboxStatus>
          <ComboboxList
            aria-label={label ?? inputLabel ?? "Search players"}
            className="relative isolate max-h-64 overflow-y-auto overscroll-contain p-2 [-ms-overflow-style:none] scrollbar-none [&::-webkit-scrollbar]:hidden"
          >
            {results.map(player => (
              <ComboboxItem
                key={player.id}
                value={String(player.id)}
                label={player.full_name}
                render={<button type="button" />}
                className={state => cn(
                  "relative flex w-full items-center gap-2 rounded-control px-3 py-1 text-left text-sm outline-none transition-colors duration-150",
                  state.highlighted ? "text-ink" : "text-ink-2",
                  "disabled:pointer-events-none disabled:opacity-45",
                )}
              >
                {state => (
                  <>
                    {state.highlighted ? (
                      <motion.span
                        aria-hidden
                        layoutId={activeLayoutId}
                        className="absolute inset-0 -z-10 rounded-control bg-inset"
                        transition={reduce ? { duration: 0 } : SPRING_LAYOUT}
                      />
                    ) : null}
                    <span className="flex min-w-0 flex-1 items-center justify-between gap-2">
                      <span className="truncate">{player.full_name}</span>
                      {player.is_active === false && <span className="shrink-0 text-meta text-ink-2">retired</span>}
                    </span>
                    <motion.span
                      aria-hidden
                      initial={false}
                      animate={{
                        opacity: state.selected ? 1 : 0,
                        transform: state.selected ? "scale(1)" : "scale(0.82)",
                      }}
                      transition={reduce ? { duration: 0 } : { duration: 0.14, ease: EASE_OUT }}
                      className="grid size-5 shrink-0 place-items-center text-ink"
                    >
                      <CheckIcon className="size-4" />
                    </motion.span>
                  </>
                )}
              </ComboboxItem>
            ))}
            <ComboboxEmpty className={cn("px-3 py-8 text-center text-sm text-ink-2", !emptyMessage && "hidden")}>{emptyMessage}</ComboboxEmpty>
          </ComboboxList>
        </ComboboxContent>
      </Combobox>
    </div>
  );
}
