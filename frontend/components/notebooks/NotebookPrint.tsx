import { useEffect, useState } from "react";
import { createPortal, flushSync } from "react-dom";
import { notebookDocument } from "@/lib/dashboard";
import type { Notebook } from "@/lib/notebooks";

export function NotebookPrint({ book, dashboard }: { book: Notebook; dashboard: boolean }) {
  const [printing, setPrinting] = useState(false);
  useEffect(() => {
    const before = () => flushSync(() => setPrinting(true));
    const after = () => setPrinting(false);
    window.addEventListener("beforeprint", before);
    window.addEventListener("afterprint", after);
    return () => {
      window.removeEventListener("beforeprint", before);
      window.removeEventListener("afterprint", after);
    };
  }, []);
  if (!printing) return null;
  const snapshot = notebookDocument(book, dashboard);
  return createPortal(<article className="notebook-print">
    <h1>{snapshot.title}</h1>
    <p>{snapshot.subtitle} · Exported {new Date(snapshot.generated).toLocaleString()}</p>
    {snapshot.blocks.map(({ heading, meta, table, lines, query }, index) => <section key={index}>
      <h2>{heading}</h2>
      {!!meta?.length && <p>{meta.join(" · ")}</p>}
      {table && <table>
        <thead><tr>{table.columns.map((title, i) => <th key={i} scope="col">{title}</th>)}</tr></thead>
        <tbody>{table.rows.map((row, j) => <tr key={j}>{row.map((value, i) => <td key={i}>{value}</td>)}</tr>)}</tbody>
      </table>}
      {query && <div>{query}</div>}
      {lines?.map((line, i) => <div key={i}>{line}</div>)}
    </section>)}
  </article>, document.body);
}
