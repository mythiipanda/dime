import { TextField } from "@/components/ds/TextField";
import { sourceLabels, type RemoteKind } from "@/lib/integrations";

export const services: RemoteKind[] = ["sheets", "drive", "slack", "notion"];
export const fieldClass = "flex min-w-0 flex-col gap-2 text-meta font-medium text-ink";
export const areaClass = "w-full min-w-0 resize-y rounded-control border border-[color:var(--control-edge)] bg-surface px-3 py-2 text-body font-normal text-ink";
export const serviceOptions = services.map(value => ({ value, label: sourceLabels[value] }));

export function LinkFields({ kind, writing, spreadsheetsOnly, link, setLink, selection, setSelection }: {
  kind: RemoteKind; writing?: boolean; spreadsheetsOnly?: boolean; link: string; setLink: (value: string) => void;
  selection: string; setSelection: (value: string) => void;
}) {
  const labels = {
    drive: writing ? "Drive folder link" : spreadsheetsOnly ? "Drive spreadsheet link" : "Drive file or Google Doc link",
    sheets: "Spreadsheet link",
    slack: writing ? "Slack channel link" : "Slack message link",
    notion: "Notion page link",
  };
  return <>
    <label className={fieldClass}>{labels[kind]}
      <TextField required type="url" maxLength={2048} value={link} onChange={event => setLink(event.target.value)} />
      {kind === "notion" && <span className="font-normal text-ink-3">{writing
        ? "Use a page link. Dime adds the text at the end of the page."
        : "Dime imports the entire page. To save an excerpt, paste it as a note."}</span>}
    </label>
    {kind === "sheets" && <label className={fieldClass}>Sheet and range
      <TextField required maxLength={150} value={selection} onChange={event => setSelection(event.target.value)} />
      <span className="font-normal text-ink-3">{writing ? "Use two columns, such as Reports!A1:B50. Dime appends a row after the table." : "Include headers, for example Rotation!A1:E100."}</span>
    </label>}
    {!writing && kind === "drive" && <SheetField selection={selection} setSelection={setSelection} />}
  </>;
}

export function SheetField({ selection, setSelection }: { selection: string; setSelection: (value: string) => void }) {
  return <label className={fieldClass}>Excel sheet or range (optional)
    <TextField value={selection} maxLength={150} onChange={event => setSelection(event.target.value)} />
    <span className="font-normal text-ink-3">Use Rotation or Rotation!A1:E100. Leave blank for the first visible sheet.</span>
  </label>;
}
