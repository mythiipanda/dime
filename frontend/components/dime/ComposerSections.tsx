"use client";

import type { ReportPayload, ReportSection } from "@/lib/report-client";
import { moveSection, removeSection, insertTextSection, updateTextSection, updatePinNote } from "@/lib/report-compose";

type Props = {
  sections: ReportSection[];
  payload: ReportPayload;
  pinTitles: Record<number, string>;
  stalePins: Record<number, boolean>;
  commit: (next: ReportPayload) => void;
};

export function ComposerSections({ sections, payload, pinTitles, stalePins, commit }: Props) {
  return (
      <div className="mt-6 space-y-3">
        {sections.map((section, index) => (
          <div key={index} className={section.kind === "pin" ? "rounded-[10px] bg-surface p-4 shadow-hairline" : "px-1 py-2"}>
            <div className="flex items-start justify-between gap-3">
              <span className="font-mono text-[10px] uppercase tracking-wide text-ink-3">
                {section.kind === "pin" ? "pinned object" : "text"}
                {section.kind === "text" && section.authored === "agent" ? " · drafted by the analyst" : ""}
              </span>
              <span className="flex items-center gap-1">
                <button className="rounded px-1.5 py-0.5 text-[11px] text-ink-3 hover:bg-field disabled:opacity-40" disabled={index === 0} onClick={() => commit({ ...payload, sections: moveSection(sections, index, -1) })} aria-label="move up">↑</button>
                <button className="rounded px-1.5 py-0.5 text-[11px] text-ink-3 hover:bg-field disabled:opacity-40" disabled={index === sections.length - 1} onClick={() => commit({ ...payload, sections: moveSection(sections, index, 1) })} aria-label="move down">↓</button>
                <button className="rounded px-1.5 py-0.5 text-[11px] text-ink-3 hover:bg-field" onClick={() => commit({ ...payload, sections: removeSection(sections, index) })} aria-label="remove section">remove</button>
              </span>
            </div>
            {section.kind === "pin" ? (
              <div className="mt-2">
                <p className="text-[12.5px] font-medium text-ink">{section.captured ? section.captured.title : pinTitles[index] ?? "Shared object"}</p>
                {section.captured && (
                  <p className="mt-1 text-[11px] leading-[1.5] text-ink-3">Frozen capture from {new Date(section.captured.captured_at).toLocaleDateString("en-US", { month: "short", day: "numeric" })}. The original belongs to the author, so this section always shows what you evaluated.</p>
                )}
                <input
                  className="mt-1.5 w-full rounded-[7px] border border-line bg-field px-2 py-1 text-[12px] text-ink-2"
                  placeholder="A note the recipient reads with this section"
                  maxLength={280}
                  value={section.note ?? ""}
                  onChange={(event) => commit({ ...payload, sections: updatePinNote(sections, index, event.target.value) })}
                />
                {stalePins[index] && (
                  <p className="mt-1.5 text-[11px] leading-[1.5] text-ink-3">The source has been edited since this section was added. Sharing captures its current state.</p>
                )}
              </div>
            ) : (
              <div className="mt-2 space-y-1.5">
                <input
                  className="w-full rounded-[7px] border border-line bg-field px-2 py-1 text-[12.5px] font-semibold text-ink"
                  placeholder="Heading"
                  maxLength={200}
                  value={section.heading ?? ""}
                  onChange={(event) => commit({ ...payload, sections: updateTextSection(sections, index, { heading: event.target.value }) })}
                />
                <textarea
                  className="w-full rounded-[7px] border border-line bg-field px-2 py-1.5 text-[12.5px] leading-[1.6] text-ink-2"
                  rows={3}
                  maxLength={4000}
                  placeholder="Narrative the recipient reads as prose."
                  value={section.body}
                  onChange={(event) => commit({ ...payload, sections: updateTextSection(sections, index, { body: event.target.value }) })}
                />
              </div>
            )}
            <button
              className="mt-2 text-[11px] text-ink-3 underline decoration-line underline-offset-2 hover:text-ink"
              onClick={() => commit({ ...payload, sections: insertTextSection(sections, index + 1) })}
            >
              add text below
            </button>
          </div>
        ))}
      </div>

  );
}
