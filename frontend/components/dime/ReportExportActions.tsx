"use client";

import { useState } from "react";
import { buildReportExport } from "@/lib/report-export";
import { desktopApp } from "@/lib/desktop";
import { exportDocumentFile } from "@/lib/export-file";
import type { SharedReportObject } from "@/lib/shared";

export function ReportExportActions({ object }: { object: SharedReportObject }) {
  const [error, setError] = useState("");
  function exportReport(format: "print" | "md") {
    const ok = exportDocumentFile(buildReportExport(object), object.title.replace(/[^a-z0-9-]/gi, "-"), format);
    setError(ok ? "" : "Pop-up blocked. Allow pop-ups to print the document.");
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-1">
      <button type="button" onClick={() => exportReport("print")} className="text-meta text-ink-3 underline decoration-line underline-offset-2 transition-colors hover:text-ink">
        {desktopApp ? "Download HTML" : "print / pdf"}
      </button>
      <button type="button" onClick={() => exportReport("md")} className="text-meta text-ink-3 underline decoration-line underline-offset-2 transition-colors hover:text-ink">
        {desktopApp ? "Download Markdown" : "markdown"}
      </button>
      {error && <span role="alert" className="text-meta text-ink-3">{error}</span>}
    </span>
  );
}
