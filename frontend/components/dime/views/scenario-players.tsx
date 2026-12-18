"use client";

import { useState, type ReactNode } from "react";
import { XIcon } from "@phosphor-icons/react";
import { playerHeadshotUrl } from "@/lib/team-colors";
import { avatarInitials } from "@/lib/player-initials";

const HEADLINE_VERBS: Record<string, string[]> = { trade: ["trade"], signing: ["sign", "signing"], extension: ["extend", "extension"], waive: ["waive"] };

export function headlineText(label: string, kind: string): string {
  let text = label.trim();
  const lower = text.toLowerCase();
  for (const verb of HEADLINE_VERBS[kind] ?? []) {
    if (lower.startsWith(`${verb} `)) {
      text = text.slice(verb.length + 1);
      break;
    }
  }
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function HeadshotImg({ id, name, boxClass, fontSize }: { id: number | undefined; name: string; boxClass: string; fontSize: string }) {
  const url = id != null ? playerHeadshotUrl(id) : null;
  const [failed, setFailed] = useState(false);
  if (!url || failed) {
    return <span aria-hidden="true" className={`flex shrink-0 items-center justify-center self-center rounded-full bg-inset font-bold text-ink-3 ${boxClass}`} style={{ fontSize }}>{avatarInitials(name)}</span>;
  }
  return <img src={url} alt="" loading="lazy" className={`shrink-0 self-center rounded-full bg-inset object-cover ${boxClass}`} onError={() => setFailed(true)} />;
}

export function PlayerAssetRow({ name, id, onRemove }: { name: string; id?: number; onRemove: () => void }) {
  return <span className="group flex min-w-0 items-center gap-2 rounded-control px-1.5 py-1 transition-colors duration-[var(--motion-fast)] hover:bg-hover">
    <HeadshotImg id={id} name={name} boxClass="size-6" fontSize="9px" />
    <span className="min-w-0 flex-1 truncate text-ui font-medium text-ink">{name}</span>
    <button type="button" aria-label={`Remove ${name}`} className="ds-row-action grid size-6 shrink-0 place-items-center rounded-control text-ink-3 transition-colors hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent-ink" onClick={onRemove}><XIcon size={14} aria-hidden="true" /></button>
  </span>;
}

export function PlayerChip({ name, id, onRemove }: { name: string; id?: number; onRemove: () => void }) {
  return <span className="inline-flex items-center gap-1.5 rounded-[var(--radius-chip)] border border-line-soft bg-surface py-0.5 pl-1 pr-2 text-meta text-ink">
    <HeadshotImg id={id} name={name} boxClass="size-5" fontSize="8px" />
    {name}
    <button type="button" aria-label={`Remove ${name}`} className="rounded-sm text-ink-3 transition-colors hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent-ink" onClick={onRemove}><XIcon size={14} aria-hidden="true" /></button>
  </span>;
}

export function Headline({ text, playerIds }: { text: string; playerIds: Record<string, number> }) {
  const names = Object.keys(playerIds).filter(name => text.includes(name)).sort((a, b) => b.length - a.length);
  if (!names.length) return <>{text}</>;
  const parts: ReactNode[] = [];
  let rest = text;
  let key = 0;
  while (rest.length) {
    const hit = names.map(name => ({ name, at: rest.indexOf(name) })).filter(candidate => candidate.at >= 0).sort((a, b) => a.at - b.at)[0];
    if (!hit) {
      parts.push(rest);
      break;
    }
    if (hit.at > 0) parts.push(rest.slice(0, hit.at));
    parts.push(<span key={key++} className="inline-flex items-center gap-1.5 align-baseline">
      <HeadshotImg id={playerIds[hit.name]} name={hit.name} boxClass="size-[1.15em]" fontSize="0.42em" />
      <span>{hit.name}</span>
    </span>);
    rest = rest.slice(hit.at + hit.name.length);
  }
  return <>{parts}</>;
}

function PlayerIdentity({ name, id }: { name: string; id?: number }) {
  return <span className="inline-flex min-w-0 max-w-full items-center gap-2">
    <HeadshotImg id={id} name={name} boxClass="size-8" fontSize="10px" />
    <span className="min-w-0 font-head text-body font-bold tracking-[-0.01em] text-ink">{name}</span>
  </span>;
}

export function PlayerSide({ names, playerIds }: { names: string[]; playerIds: Record<string, number> }) {
  return <span className="inline-flex min-w-0 max-w-full flex-wrap items-center gap-x-3 gap-y-1.5">
    {names.map(name => <PlayerIdentity key={name} name={name} id={playerIds[name]} />)}
  </span>;
}
