"use client";

import { useId, useMemo, useState, type ReactElement } from "react";
import { ExportIcon } from "@phosphor-icons/react";
import { Button } from "@/components/ds/Button";
import { Select } from "@/components/ds/Select";
import { TextField } from "@/components/ds/TextField";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { downloadBlob, downloadText } from "@/lib/download";
import { notebookDocument, isPartialResult } from "@/lib/dashboard";
import { exportDocumentMarkdown } from "@/lib/export-document";
import { exportDocumentFile } from "@/lib/export-file";
import { notebookMarkdown, type Notebook } from "@/lib/notebooks";
import { confirmExport, previewExport, sourceLabels, type ExportPreview, type RemoteKind } from "@/lib/integrations";
import { ConnectionSetup, useConnection } from "./ConnectionSetup";
import { areaClass, fieldClass, LinkFields, serviceOptions, services } from "./SourceFields";

const operation = {
  sheets: "Append one row with the title and text",
  slack: "Post a message to this channel",
  drive: "Create a text file in this folder",
  notion: "Append a paragraph to this page",
};
const destinations = [{ value: "local", label: "This device" }, ...serviceOptions];

const formats = [
  { value: "html", label: "Offline snapshot (.html)", action: "Download snapshot" },
  { value: "xlsx", label: "Excel workbook (.xlsx)", action: "Download workbook" },
  { value: "md", label: "Markdown (.md)", action: "Download Markdown" },
];

type Content = { text: string; report?: never } | { text?: never; report: { book: Notebook; dashboard: boolean } };

function ExportForm({ initialTitle, content, onBusy, onDownload }: {
  initialTitle: string;
  content: Content;
  onBusy: (busy: boolean) => void;
  onDownload: () => void;
}) {
  const destinationLabel = useId();
  const formatLabel = useId();
  // A background save or refresh must not change what the analyst reviewed.
  const [{ report, text: initialText }] = useState(content);
  const [format, setFormat] = useState(report ? "html" : "md");
  const [kind, setKind] = useState<RemoteKind | null>(null);
  const [title, setTitle] = useState(initialTitle);
  const [edited, setText] = useState<string>();
  const asText = !!kind || format === "md";
  const text = useMemo(() => {
    if (!asText) return "";
    if (edited !== undefined) return edited;
    if (!report) return initialText;
    return report.dashboard ? exportDocumentMarkdown(notebookDocument(report.book, true)) : notebookMarkdown(report.book);
  }, [asText, edited, initialText, report]);
  const [link, setLink] = useState("");
  const [selection, setSelection] = useState("");
  const [review, setReview] = useState<{ preview: ExportPreview; attempt: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");
  const connection = useConnection(kind, "write");
  const preview = review && (sent || review.attempt === connection.attempt) ? review.preview : null;
  const available = connection.status === "ready";
  const titleLength = title.trim().length;
  const excess = kind === "slack" ? text.length + titleLength + 2 - 4000 : kind ? text.length - 32000 : 0;
  const filename = title.trim().replace(/\.(md|xlsx|html?)$/i, "").trim();
  const cells = report?.book.cells.filter(cell => !report.dashboard || cell.dashboard) ?? [];
  const partial = cells.some(cell => isPartialResult(cell.result));
  const valid = (asText ? !!text.trim() : !!cells.length) && titleLength > 0 && titleLength <= 160 && (kind || !!filename) && excess <= 0;

  async function download() {
    if (kind || !valid || busy) return;
    setBusy(true);
    onBusy(true);
    setError("");
    try {
      if (format === "xlsx" && report) {
        const { writeWorkbook } = await import("@/lib/notebook-workbook");
        downloadBlob(filename + ".xlsx", await writeWorkbook(report.book, report.dashboard));
      } else if (format === "html" && report) {
        exportDocumentFile(notebookDocument(report.book, report.dashboard), filename);
      } else {
        downloadText(filename + ".md", text, "text/markdown");
      }
      onDownload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Couldn’t prepare the file. Try another format.");
    } finally {
      setBusy(false);
      onBusy(false);
    }
  }

  async function submit() {
    if (!kind || !valid || !available || busy || sent) return;
    setBusy(true);
    onBusy(true);
    setError("");
    try {
      if (preview) {
        await confirmExport(preview.ticket);
        setSent(true);
      } else {
        const destination = { kind, url: link.trim(), ...(kind === "sheets" ? { selection: selection.trim() } : {}) };
        const next = await previewExport(destination, title.trim(), text);
        setReview({ preview: next, attempt: connection.attempt });
      }
    } catch (cause) {
      setReview(null);
      setError(cause instanceof Error ? cause.message : "Export failed.");
    } finally {
      setBusy(false);
      onBusy(false);
    }
  }

  const scope = report?.dashboard ? "pinned tile" : "cell";
  const summary = report && [
    `${cells.length} ${scope}${cells.length === 1 ? "" : "s"}`,
    report.book.revision ? `Version ${report.book.revision}` : "Current draft",
  ].join(" · ");

  return <div className="flex min-w-0 flex-col gap-4">
    <div>
      <DialogTitle className="font-head text-section leading-7 font-semibold">{sent ? "Export complete" : preview ? "Review export" : !kind && report ? report.dashboard ? "Export dashboard" : "Export notebook" : "Export"}</DialogTitle>
      <DialogDescription className="mt-1 text-ui text-ink-2">{sent && kind ? `Sent to ${sourceLabels[kind]}.` : preview && kind
        ? operation[kind] + "." : kind ? "Nothing is sent until you confirm." : summary || "Download a Markdown file or choose another destination."}</DialogDescription>
    </div>
    {preview ? <div className="min-w-0 space-y-3 [overflow-wrap:anywhere]">
      <p className="text-ui"><a href={preview.destination.url} target="_blank" rel="noopener noreferrer" className="text-accent-ink underline">{preview.destination.url}</a>{preview.destination.selection && <span className="block">{preview.destination.selection}</span>}</p>
      <div className="max-h-64 overflow-auto rounded-control bg-inset p-3 text-ui" role="region" aria-label="Export contents" tabIndex={0}>
        <p className="font-bold">{preview.title}{kind === "drive" && ".txt"}</p>
        <p className="mt-2 whitespace-pre-wrap">{preview.text}</p>
      </div>
      {!sent && <p className="text-meta text-ink-3">This preview expires in five minutes. Check the text for private information.</p>}
    </div> : <fieldset disabled={busy} className="grid min-w-0 gap-4">
      <div className={fieldClass}><span id={destinationLabel}>Destination</span>
        <Select aria-labelledby={destinationLabel} options={destinations} value={kind ?? "local"} onValueChange={value => {
          const next = services.find(service => service === value) ?? null;
          if (next !== kind) { setKind(next); setLink(""); setSelection(""); setError(""); setReview(null); }
        }} />
      </div>
      {!available && kind ? <ConnectionSetup kind={kind} writing {...connection} /> : <>
        {!kind && report && <div className={fieldClass}>
          <span id={formatLabel}>File format</span>
          <Select aria-labelledby={formatLabel} options={formats} value={format} onValueChange={value => { setFormat(value); setError(""); }} />
          {format !== "md" && <p className="text-meta font-normal text-ink-2">
            {format === "xlsx" ? "Includes an overview and a worksheet for each result table." : "Opens in any browser with the data and queries included."}
          </p>}
        </div>}
        {kind && <LinkFields writing kind={kind} link={link} setLink={setLink} selection={selection} setSelection={setSelection} />}
        <label className={fieldClass}>{kind ? "Title" : "File name"}<TextField value={title} onChange={event => setTitle(event.target.value)} maxLength={160} /></label>
        {asText && <label className={fieldClass}>Text<textarea className={areaClass} rows={5} value={text} onChange={event => setText(event.target.value)} aria-invalid={excess > 0} /></label>}
        {!asText && !cells.length && <p role="status" className="text-ui text-ink-2">{report?.dashboard ? "Pin a cell in the notebook to include it here." : "Add a cell before downloading this notebook."}</p>}
        {partial && <p role="status" className="text-meta text-ink-2">Some tables include only the saved page of results.</p>}
        {excess > 0 && <p role="status" className="text-meta text-red">Shorten the export by {excess.toLocaleString()} {excess === 1 ? "character" : "characters"} or download the full text to this device.</p>}
        {review && <p role="status" className="text-meta text-ink-2">Connections changed. Review the export again before sending.</p>}
      </>}
    </fieldset>}
    {error && <p role="alert" className="text-ui text-red">{error}</p>}
    <div className="flex flex-wrap justify-end gap-2">
      <DialogClose asChild><Button disabled={busy} variant="quiet">{sent ? "Done" : "Cancel"}</Button></DialogClose>
      {preview && !sent && <Button disabled={busy} onClick={() => setReview(null)}>Edit</Button>}
      {!kind && <Button variant="accent" loading={busy} disabled={!valid} onClick={() => void download()}>
        {formats.find(option => option.value === format)?.action}
      </Button>}
      {kind && !sent && available && <Button key={preview ? "send" : "review"} variant="accent" loading={busy} disabled={!valid || !link.trim() || (kind === "sheets" && !selection.trim())}
        onClick={() => void submit()}>{preview ? `Send to ${sourceLabels[kind]}` : "Review export"}</Button>}
    </div>
  </div>;
}

export function ExportButton({ title, trigger, ...content }: Content & { title: string; trigger?: ReactElement }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  return <Dialog open={open} onOpenChange={next => { if (!busy) setOpen(next); }}>
    <DialogTrigger asChild>{trigger ?? <Button size="sm" variant="quiet" disabled={!content.report && !content.text.trim()} aria-label="Export" title="Export">
      <ExportIcon size={16} aria-hidden="true" /><span className={content.report ? "max-sm:hidden" : undefined}>Export</span>
    </Button>}</DialogTrigger>
    <DialogContent className="p-4 sm:p-6"><ExportForm initialTitle={title} content={content} onBusy={setBusy} onDownload={() => setOpen(false)} /></DialogContent>
  </Dialog>;
}
