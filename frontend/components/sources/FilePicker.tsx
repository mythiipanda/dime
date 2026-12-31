"use client";

import { useEffect, useId, useState, type RefObject } from "react";
import { FilePlusIcon, XIcon } from "@phosphor-icons/react";
import { Button } from "@/components/ds/Button";
import { fileKind, MAX_SOURCE_FILE_BYTES, sourceLabels, type LocalKind } from "@/lib/integrations";

type Props = {
  input: RefObject<HTMLInputElement | null>;
  file: File | null;
  replace?: LocalKind;
  spreadsheetsOnly?: boolean;
  disabled: boolean;
  onChange: (file: File | null) => void;
};

const tables = ".csv,.tsv,.xlsx";
const documents = ".pdf,.md,.markdown,.txt";

function fileSize(bytes: number) {
  return bytes < 1024 ? `${bytes} ${bytes === 1 ? "byte" : "bytes"}` :
    `${(bytes / 1024).toLocaleString(undefined, { maximumFractionDigits: 1 })} KiB`;
}

export function FilePicker({ input, file, replace, spreadsheetsOnly, disabled, onChange }: Props) {
  const id = useId();
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState("");
  const accept = replace ? replace === "md" ? ".md,.markdown" : "." + replace
    : spreadsheetsOnly ? tables : tables + "," + documents;
  const formats = replace ? sourceLabels[replace] : spreadsheetsOnly ? "CSV, TSV or Excel (.xlsx)"
    : "CSV, TSV, Excel (.xlsx), PDF, Markdown or plain text";
  const kind = file && fileKind(file.name);
  const isDocument = kind === "pdf" || kind === "md" || kind === "txt";
  const hint = !file ? `${formats} · 512 KiB max` : isDocument ? "Up to 32,000 characters of readable text."
    : replace ? "" : (spreadsheetsOnly ? "Use headers and at least two columns." : "Use a header row.") +
      " Up to 1,000 data rows, 50 columns and 20,000 cells.";
  const description = [file && id + "-file", (error || hint) && id + "-hint"].filter(Boolean).join(" ");

  useEffect(() => {
    // An unhandled file drop navigates away from the draft in desktop browsers.
    function preventNavigation(event: DragEvent) {
      if (event.defaultPrevented || !event.dataTransfer?.types.includes("Files")) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "none";
    }
    window.addEventListener("dragover", preventNavigation);
    window.addEventListener("drop", preventNavigation);
    return () => {
      window.removeEventListener("dragover", preventNavigation);
      window.removeEventListener("drop", preventNavigation);
    };
  }, []);

  function clear(reason = "") {
    if (input.current) input.current.value = "";
    setError(reason);
    onChange(null);
    input.current?.focus();
  }

  function select(files: FileList) {
    if (disabled || !input.current) return;
    if (files.length !== 1) return clear("Choose one file at a time.");
    const next = files[0];
    if (!accept.split(",").some(suffix => next.name.toLowerCase().endsWith(suffix)))
      return clear(replace ? `Choose the same file type (${formats}).` : `Choose a ${formats} file.`);
    if (!next.size) return clear("This file is empty. Choose a file with data.");
    if (next.size > MAX_SOURCE_FILE_BYTES) return clear("This file exceeds 512 KiB. Choose a smaller file.");
    // Keep the native control's accessible value in sync with the file used for preview and save.
    if (input.current.files !== files && files instanceof window.FileList) input.current.files = files;
    setError("");
    onChange(next);
  }

  return <div className="grid min-w-0 gap-2 text-meta"
    onDragOver={event => {
      if (!event.dataTransfer.types.includes("Files")) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = disabled ? "none" : "copy";
      setDragging(!disabled);
    }}
    onDragLeave={event => {
      if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDragging(false);
    }}
    onDrop={event => {
      setDragging(false);
      const { files, types, items } = event.dataTransfer;
      if (!files.length && !types.includes("Files")) return;
      event.preventDefault();
      if (disabled) return;
      if (items?.[0]?.webkitGetAsEntry?.()?.isDirectory) return clear("Choose a file inside the folder.");
      select(files);
      input.current?.focus();
    }}>
    <label htmlFor={id} className="font-medium">{replace ? `Updated ${sourceLabels[replace]} file` : "File"}</label>
    <div className="flex min-w-0 items-center gap-2">
      <label className={`relative flex min-h-12 min-w-0 flex-1 items-center gap-3 rounded-control border px-3 py-2 text-ui has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-accent-ink ${dragging
        ? "border-accent-ink bg-accent-tint" : error ? "border-red" : "border-[color:var(--control-edge)] bg-surface hover:border-accent-ink"}`}>
        <input ref={input} id={id} type="file" accept={accept} required={!file} disabled={disabled}
          aria-label={file ? "Change file" : "Choose file"} title={file?.name} aria-invalid={!!error} aria-describedby={description}
          className="absolute inset-0 size-full cursor-pointer opacity-0 disabled:cursor-wait"
          onChange={event => { if (event.currentTarget.files?.length) select(event.currentTarget.files); }} />
        {file ? <span role="status" id={id + "-file"} className="grid min-w-0 flex-1 gap-1">
          <bdi className="line-clamp-2 font-medium [overflow-wrap:anywhere]">{file.name}</bdi>
          <span className="text-meta text-ink-2 tabular-nums">{fileSize(file.size)} · {kind?.toUpperCase()}</span>
        </span> : <FilePlusIcon size={20} aria-hidden="true" className="shrink-0 text-ink-2" />}
        <span className="shrink-0 font-medium text-accent-ink">{file ? <>Change<span className="@max-sm/editor:hidden"> file</span></> : "Choose file"}</span>
        {!file && <span className="text-ink-2 any-pointer-coarse:hidden">or drop it here</span>}
      </label>
      {file && <Button variant="quiet" size="icon" aria-label="Remove file" title="Remove file" onClick={() => clear()}>
        <XIcon size={16} aria-hidden="true" />
      </Button>}
    </div>
    {(error || hint) && <span id={id + "-hint"} role={error ? "alert" : undefined} className={error ? "text-red" : "text-ink-2"}>{error || hint}</span>}
  </div>;
}
