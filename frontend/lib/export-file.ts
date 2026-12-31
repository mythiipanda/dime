import { downloadText } from "./download";
import { desktopApp } from "./desktop";
import { exportDocumentHtml, exportDocumentMarkdown, type ExportDocument } from "./export-document";

export function exportDocumentFile(doc: ExportDocument, filename: string, format: "html" | "md" | "print" = "html"): boolean {
  if (format === "print" && !desktopApp) {
    const win = window.open("", "_blank");
    if (!win) return false;
    win.document.write(exportDocumentHtml(doc));
    win.document.close();
    win.print();
  } else if (format === "md") {
    downloadText(filename + ".md", exportDocumentMarkdown(doc), "text/markdown");
  } else {
    downloadText(filename + ".html", exportDocumentHtml(doc), "text/html");
  }
  return true;
}
