import { useCallback, useEffect, useRef, useState } from "react";
import { getSource, listSources, type SourceSnapshot, type SourceSummary } from "@/lib/integrations";
import { spreadsheet, spreadsheetKind } from "@/lib/table-analysis";
import { salaryColumn } from "@/lib/contracts";

type Selection = { id: string; revision?: number };

type Tool = "cap" | "compare";

function initialTable(sources: SourceSummary[], key: string | undefined, tool?: Tool): Selection | undefined {
  if (key) {
    try {
      const saved = JSON.parse(window.sessionStorage.getItem(key) ?? "null");
      const table = sources.find(entry => entry.id === saved?.id);
      if (table && Number.isSafeInteger(saved.revision) && saved.revision > 0 && saved.revision <= table.revision)
        return { id: table.id, revision: saved.revision };
    } catch {}
  }
  const available = sources.filter(spreadsheet);
  if (tool === "cap") return available.find(entry => entry.columns.some(salaryColumn));
  if (tool === "compare") return available.find(entry => !entry.columns.some(salaryColumn)) ?? available[0];
  return available[0];
}

export function useSpreadsheet(projectId: string, initial?: Selection, tool?: Tool) {
  const key = tool && `dime.sheet:${projectId}:${tool}`;
  const [tables, setTables] = useState<SourceSummary[]>();
  const [selection, setSelection] = useState<Selection>();
  const [loaded, setLoaded] = useState<SourceSnapshot>();
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const request = useRef<AbortController | null>(null);
  const { id, revision } = initial ?? {};

  useEffect(() => {
    if (!key || !loaded) return;
    const { id, revision } = loaded;
    try { window.sessionStorage.setItem(key, JSON.stringify({ id, revision })); } catch {}
  }, [loaded, key]);

  const choose = useCallback((next: Selection | undefined, available: SourceSummary[]) => {
    request.current?.abort();
    setLoaded(undefined);
    setSelection(next);
    setError("");
    if (!next || next.id === "sample") return;
    const entry = available.find(row => row.id === next.id && row.project_id === projectId);
    const version = next.revision ?? entry?.revision;
    if (!entry || !version || !Number.isSafeInteger(version) || version < 1 || version > entry.revision) {
      setError("This spreadsheet version is unavailable. Choose another source.");
      return;
    }
    const controller = new AbortController();
    request.current = controller;
    getSource(entry.id, version, controller.signal).then(snapshot => {
      if (controller.signal.aborted) return;
      if (snapshot.id !== entry.id || snapshot.revision !== version || snapshot.project_id !== projectId || !spreadsheet(snapshot))
        throw new Error("Unexpected source version.");
      setLoaded(snapshot);
    }).catch(() => {
      if (!controller.signal.aborted) setError("Couldn’t load the selected version. Try again or choose another spreadsheet.");
    });
  }, [projectId]);

  useEffect(() => {
    const controller = new AbortController();
    request.current = controller;
    setError("");
    setTables(undefined);
    setLoaded(undefined);
    listSources(projectId, controller.signal).then(list => {
      if (controller.signal.aborted) return;
      const sources = list.filter(source => source.project_id === projectId && spreadsheetKind(source));
      const next = id !== undefined ? { id, revision } : initialTable(sources, key, tool);
      // A replacement can have fewer columns. Validate the requested snapshot against its own schema.
      const available = sources.filter(row => spreadsheet(row) ||
        (row.id === next?.id && next.revision !== undefined && next.revision > 0 && next.revision < row.revision));
      setTables(available);
      choose(next, available);
    }).catch(() => {
      if (!controller.signal.aborted) setError("Couldn’t load this project’s spreadsheets.");
    });
    return () => request.current?.abort();
  }, [projectId, id, revision, attempt, choose, key, tool]);

  function add(source: SourceSnapshot) {
    request.current?.abort();
    if (!spreadsheet(source) || source.project_id !== projectId) {
      setLoaded(undefined);
      setSelection(undefined);
      setError("Saved in Sources. Choose at least two columns. For text files, separate them with commas or tabs.");
      return false;
    }
    setTables(items => [source, ...(items ?? []).filter(item => item.id !== source.id)]);
    setError("");
    setSelection(source);
    setLoaded(source);
    return true;
  }

  const loading = !error && (!tables || (!!selection && selection.id !== "sample" && !loaded));
  const latest = tables?.find(row => row.id === selection?.id);
  const options = (tables ?? []).map(row => {
    const chosen = row.id === loaded?.id ? loaded : row;
    return { value: row.id, label: `v${chosen.revision} · ${chosen.title}` };
  });
  return {
    tables, selected: selection?.id, source: loaded, latest, options, error, loading, add,
    select: (id: string) => choose({ id }, tables ?? []),
    retry: () => setAttempt(n => n + 1),
  };
}
