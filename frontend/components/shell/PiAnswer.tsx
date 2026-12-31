"use client";

import { useMemo, type ReactNode } from "react";
import { CitationChip } from "../ds/CitationChip";
import { useEvidenceDrawer } from "../dime/EvidenceDrawer";
import type { VerificationCarry } from "../../lib/dime-stream";
import { normalizeAnswerText } from "../../lib/stream/sanitize";
import { AnswerMarkdown, MarkdownLink } from "../ds/AnswerMarkdown";
import { citationDetails } from "../../lib/citation-details";
import { findFigureLinks, injectFigureLinks, parseEvidenceHref } from "../../lib/evidence-links";
import type { AnchorSelector, PiSource } from "../../lib/evidence";

type AnchorProps = { href?: string; children?: ReactNode };

function useEvidenceLinkComponents(sources: ReadonlyMap<string, PiSource>, keyPrefix: string) {
  const drawer = useEvidenceDrawer();
  return useMemo(() => {
    if (!drawer) return undefined;
    const renderAnchor = ({ href, children }: AnchorProps) => {
      const parts = parseEvidenceHref(typeof href === "string" ? href : undefined);
      if (!parts) return <MarkdownLink href={href}>{children}</MarkdownLink>;
      const source = sources.get(parts.ref);
      if (!source || parts.row >= source.rows.length) return <span>{children}</span>;
      const label = typeof children === "string" ? children : parts.ref;
      const figureKey = parts.occurrence === null ? undefined : `${keyPrefix}.${parts.occurrence}`;
      return (
        <button
          type="button"
          className="evidence-figure-link"
          aria-label={`${label} — inspect the source row behind this figure`}
          data-figure-key={figureKey}
          onClick={event => drawer.openEvidence({ source, row: parts.row, columns: parts.columns, figureKey, figure: label }, event.currentTarget)}
        >
          {children}
        </button>
      );
    };
    return { a: renderAnchor };
  }, [drawer, sources, keyPrefix]);
}

export function EvidenceBlockMarkdown({ text, anchors, sources, animating, className, keyPrefix }: { text: string; anchors: AnchorSelector[]; sources: ReadonlyMap<string, PiSource>; animating: boolean; className?: string; keyPrefix: string }) {
  const components = useEvidenceLinkComponents(sources, keyPrefix);
  const normalized = useMemo(() => normalizeAnswerText(text), [text]);
  const linked = useMemo(() => injectFigureLinks(normalized, findFigureLinks(normalized, anchors, sources)), [normalized, anchors, sources]);
  return <AnswerMarkdown fallback={normalized} animating={animating} className={className} components={components}>{linked}</AnswerMarkdown>;
}

export function PiAnswer({ text, carry, prefix, animating = false }: { text: string; carry: VerificationCarry | null; prefix: string; animating?: boolean }) {
  const sources = useMemo(() => new Map((carry?.sources ?? []).map(source => [source.ref, source])), [carry]);
  if (!text && !carry?.submission?.blocks.length) return null;
  if (!carry?.submission?.blocks.length) return <AnswerMarkdown animating={animating} className="answer-verdict">{normalizeAnswerText(text)}</AnswerMarkdown>;
  return <>{carry.submission.blocks.map((block, index) => <div key={index} className="my-3">
    <EvidenceBlockMarkdown text={block.text} anchors={block.anchors} sources={sources} animating={animating} className={index === 0 ? "answer-verdict" : undefined} keyPrefix={`${prefix}b${index}`} />
    {block.anchors.map((anchor, anchorIndex) => {
      const source = sources.get(anchor.ref);
      return source ? <CitationChip key={anchorIndex} index={anchorIndex} chipId={`${prefix}citation-b${index}-a${anchorIndex}`} claim={`${source.label} · row ${anchor.row + 1} · ${anchor.columns.join(", ")}`} detail={citationDetails(source, anchor, prefix)} /> : <span key={anchorIndex} className="text-meta text-orange">Source {anchorIndex + 1} unavailable</span>;
    })}
  </div>)}</>;
}
