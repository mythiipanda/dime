"use client";

import type { ReportPayload, ReportSection } from "@/lib/report-client";
import { moveSection, removeSection, insertTextSection, updateTextSection, updatePinNote } from "@/lib/report-compose";
import { Button } from "@/components/ds/Button";
import { ArrowUp, ArrowDown, Trash2, Plus } from "lucide-react";

type Props = {
  sections: ReportSection[];
  payload: ReportPayload;
  pinTitles: Record<number, string>;
  stalePins: Record<number, boolean>;
  commit: (next: ReportPayload) => void;
};

export function ComposerSections({ sections, payload, pinTitles, stalePins, commit }: Props) {
  return (
    <div className="mt-6">
      {sections.map((section, index) => (
        <section key={index} aria-label={section.kind === "pin" ? `Pinned object section ${index + 1}` : `Text section ${index + 1}`} className="group border-t border-line py-5 first:border-t-0 first:pt-0">
          <div className="flex items-center justify-between gap-3">
            <span className="text-[10px] font-semibold uppercase tracking-[0.07em] text-ink-3">
              {section.kind === "pin" ? "Pinned object" : "Text"}
              {section.kind === "text" && section.authored === "agent" ? " · drafted by the analyst" : ""}
            </span>
            <span className="flex items-center gap-1">
              <Button variant="quiet" size="icon" aria-label="Move section up" disabled={index === 0} onClick={() => commit({ ...payload, sections: moveSection(sections, index, -1) })}><ArrowUp size={14} aria-hidden="true" /></Button>
              <Button variant="quiet" size="icon" aria-label="Move section down" disabled={index === sections.length - 1} onClick={() => commit({ ...payload, sections: moveSection(sections, index, 1) })}><ArrowDown size={14} aria-hidden="true" /></Button>
              <Button variant="quiet" size="icon" aria-label="Remove section" onClick={() => commit({ ...payload, sections: removeSection(sections, index) })}><Trash2 size={14} aria-hidden="true" /></Button>
            </span>
          </div>
          {section.kind === "pin" ? (
            <div className="mt-3 rounded-[10px] bg-surface p-4 shadow-hairline">
              <p className="text-ui font-bold text-ink">{section.captured ? section.captured.title : pinTitles[index] ?? "Shared object"}</p>
              {section.captured && (
                <p className="mt-1 text-meta leading-[1.5] text-ink-3">Frozen capture from {new Date(section.captured.captured_at).toLocaleDateString("en-US", { month: "short", day: "numeric" })}. The original belongs to the author, so this section always shows what you evaluated.</p>
              )}
              <input
                className="mt-2 w-full rounded-[7px] border border-line bg-field px-2.5 py-1.5 text-meta text-ink-2"
                placeholder="A note the recipient reads with this section"
                maxLength={280}
                value={section.note ?? ""}
                onChange={(event) => commit({ ...payload, sections: updatePinNote(sections, index, event.target.value) })}
              />
              {stalePins[index] && (
                <p className="mt-1.5 text-meta leading-[1.5] text-ink-3">The source has been edited since this section was added. Sharing captures its current state.</p>
              )}
            </div>
          ) : (
            <div className="mt-3 space-y-2">
              <input
                className="w-full border-0 bg-transparent p-0 font-head text-ui font-bold text-ink outline-none placeholder:text-ink-3 focus-visible:outline-2 focus-visible:outline-accent-ink"
                placeholder="Heading"
                maxLength={200}
                value={section.heading ?? ""}
                onChange={(event) => commit({ ...payload, sections: updateTextSection(sections, index, { heading: event.target.value }) })}
              />
              <textarea
                className="w-full resize-y rounded-[7px] border border-line-soft bg-transparent px-2.5 py-1.5 text-[13px] leading-[19px] text-ink-2 outline-none placeholder:text-ink-3 focus-visible:border-line"
                rows={3}
                maxLength={4000}
                placeholder="Narrative the recipient reads as prose."
                value={section.body}
                onChange={(event) => commit({ ...payload, sections: updateTextSection(sections, index, { body: event.target.value }) })}
              />
            </div>
          )}
          <div className="mt-2">
            <Button variant="quiet" size="sm" onClick={() => commit({ ...payload, sections: insertTextSection(sections, index + 1) })}>
              <Plus size={13} aria-hidden="true" />Add text below
            </Button>
          </div>
        </section>
      ))}
    </div>
  );
}
