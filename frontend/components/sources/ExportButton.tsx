"use client";

import { useState } from "react";
import { ExportIcon } from "@phosphor-icons/react";
import { Button } from "@/components/ds/Button";
import { Select } from "@/components/ds/Select";
import { TextField } from "@/components/ds/TextField";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { confirmExport, previewExport, sourceLabels, type ExportPreview, type RemoteKind } from "@/lib/integrations";
import { areaClass, fieldClass, LinkFields, serviceOptions, services } from "./SourceFields";

const operation = {
  sheets: "Append one row with the title and text",
  slack: "Post a message to this channel",
  drive: "Create a text file in this folder",
  notion: "Append a paragraph to this page",
};

function ExportForm({ initialTitle, initialText, onBusy }: { initialTitle: string; initialText: string; onBusy: (busy: boolean) => void }) {
  const [kind, setKind] = useState<RemoteKind>("sheets");
  const [title, setTitle] = useState(initialTitle);
  const [text, setText] = useState(initialText);
  const [link, setLink] = useState("");
  const [selection, setSelection] = useState("");
  const [preview, setPreview] = useState<ExportPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");

  async function submit() {
    if (busy || sent) return;
    setBusy(true);
    onBusy(true);
    setError("");
    try {
      if (preview) {
        await confirmExport(preview.ticket);
        setSent(true);
      } else {
        const destination = { kind, url: link.trim(), ...(kind === "sheets" ? { selection: selection.trim() } : {}) };
        setPreview(await previewExport(destination, title.trim(), text));
      }
    } catch (cause) {
      setPreview(null);
      setError(cause instanceof Error ? cause.message : "Export failed.");
    } finally {
      setBusy(false);
      onBusy(false);
    }
  }

  return <div className="flex min-w-0 flex-col gap-4">
    <div>
      <DialogTitle className="font-head text-lg font-bold">{sent ? "Export complete" : preview ? "Review export" : "Export"}</DialogTitle>
      <DialogDescription className="mt-1 text-ui text-ink-2">{sent ? `Sent to ${sourceLabels[kind]}.` : preview ? operation[kind] + "." : "Review the destination and contents before sending."}</DialogDescription>
    </div>
    {preview ? <div className="min-w-0 space-y-3 [overflow-wrap:anywhere]">
      <p className="text-ui"><a href={preview.destination.url} target="_blank" rel="noopener noreferrer" className="text-accent-ink underline">{preview.destination.url}</a>{preview.destination.selection && <span className="block">{preview.destination.selection}</span>}</p>
      <div className="max-h-64 overflow-auto rounded-control bg-inset p-3 text-ui" role="region" aria-label="Export contents" tabIndex={0}>
        <p className="font-bold">{preview.title}{kind === "drive" && ".txt"}</p>
        <p className="mt-2 whitespace-pre-wrap">{preview.text}</p>
      </div>
      {!sent && <p className="text-meta text-ink-3">This preview expires in five minutes. Check the text for private information.</p>}
    </div> : <fieldset disabled={busy} className="grid min-w-0 gap-4">
      <div className={fieldClass}>Destination
        <Select aria-label="Destination" options={serviceOptions} value={kind} onValueChange={value => {
          const next = services.find(service => service === value);
          if (next && next !== kind) { setKind(next); setLink(""); setSelection(""); setError(""); }
        }} />
      </div>
      <LinkFields writing kind={kind} link={link} setLink={setLink} selection={selection} setSelection={setSelection} />
      <label className={fieldClass}>Title<TextField value={title} onChange={event => setTitle(event.target.value)} maxLength={160} /></label>
      <label className={fieldClass}>Text<textarea className={areaClass} rows={5} value={text} onChange={event => setText(event.target.value)} /></label>
    </fieldset>}
    {error && <p role="alert" className="text-ui text-red">{error}</p>}
    <div className="flex flex-wrap justify-end gap-2">
      <DialogClose asChild><Button disabled={busy} variant="quiet">{sent ? "Done" : "Cancel"}</Button></DialogClose>
      {preview && !sent && <Button disabled={busy} onClick={() => setPreview(null)}>Edit</Button>}
      {!sent && <Button key={preview ? "send" : "review"} variant="accent" loading={busy} disabled={!text.trim() || !title.trim() || !link.trim() || (kind === "sheets" && !selection.trim())}
        onClick={() => void submit()}>{preview ? `Send to ${sourceLabels[kind]}` : "Review export"}</Button>}
    </div>
  </div>;
}

export function ExportButton({ title, text, compact = false }: { title: string; text: string; compact?: boolean }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  return <Dialog open={open} onOpenChange={next => { if (!busy) setOpen(next); }}>
    <DialogTrigger asChild><Button size={compact ? "icon" : "sm"} variant="quiet" disabled={!text.trim()} aria-label="Export" title="Export">
      <ExportIcon size={compact ? 16 : 20} aria-hidden="true" />{!compact && "Export"}
    </Button></DialogTrigger>
    <DialogContent className="p-4 sm:p-6"><ExportForm initialTitle={title} initialText={text} onBusy={setBusy} /></DialogContent>
  </Dialog>;
}
