"use client";

import { useState } from "react";
import { buildReportExport } from "@/lib/report-export";
import { exportDocumentHtml, exportDocumentMarkdown } from "@/lib/export-document";
import type { SharedReportObject } from "@/lib/shared";

export function ReportExportActions({ object }: { object: SharedReportObject }) {
  const [error, setError] = useState("");
  function print() {
    const doc = buildReportExport(object);
    const win = window.open("", "_blank");
    if (!win) {
      setError("Pop-up blocked. Allow pop-ups to print the document.");
      return;
    }
    win.document.write(exportDocumentHtml(doc));
    win.document.close();
    win.print();
  }
  function markdown() {
    const doc = buildReportExport(object);
    const url = URL.createObjectURL(new Blob([exportDocumentMarkdown(doc)], { type: "text/markdown;charset=utf-8;" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `${object.title.replace(/[^a-z0-9-]/gi, "-")}.md`;
    a.click();
    URL.revokeObjectURL(url);
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-1">
      <button type="button" onClick={print} className="text-[11.5px] text-ink-3 underline decoration-line underline-offset-2 transition-colors hover:text-ink">
        print / pdf
      </button>
      <button type="button" onClick={markdown} className="text-[11.5px] text-ink-3 underline decoration-line underline-offset-2 transition-colors hover:text-ink">
        markdown
      </button>
      {error && <span className="text-[11px] text-ink-3">{error}</span>}
    </span>
  );
}
