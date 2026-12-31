import { sameResults } from "./dashboard-updates";
import type { Notebook, NotebookCell } from "./notebooks";
import type { ObjectVersion } from "./objects-client";

// Sharing records a snapshot, but only an edit or restore advances the notebook's revision.
export function versionName(version: ObjectVersion) {
  if (version.trigger === "share") return "Shared copy";
  return "Version " + (version.revision ?? version.seq);
}

export function previousSave(versions: ObjectVersion[], revision: number) {
  return versions.find(item => item.revision !== null && item.revision < revision);
}

function comparisonFields(cell: NotebookCell) {
  const pin = cell.dashboard;
  return JSON.stringify([
    cell.kind, cell.source, cell.error, cell.error_kind, cell.result?.answer,
    cell.result?.tables, cell.result?.sources?.map(source => [source.id, source.revision, source.title]),
    pin && [pin.title, pin.display, pin.value_column, pin.label_column, !!pin.wide],
    cell.analysis,
  ]);
}

export function notebookChanges(before: Notebook, after: Notebook) {
  const old = new Map(before.cells.map((cell, index) => [cell.id, { cell, index }]));
  const current = new Map(after.cells.map((cell, index) => [cell.id, { cell, index }]));
  // Compare relative order among surviving cells so an insertion doesn't mark the whole notebook as moved.
  const retained = [...old.keys()].filter(id => current.has(id));
  const ordered = [...current.keys()].filter(id => old.has(id));
  const ids = [...current.keys(), ...[...old.keys()].filter(id => !current.has(id))];
  return ids.flatMap(id => {
    const a = old.get(id);
    const b = current.get(id);
    const moved = !!a && !!b && retained.indexOf(id) !== ordered.indexOf(id);
    const edited = !!a && !!b && (comparisonFields(a.cell) !== comparisonFields(b.cell)
      || !sameResults({ cell: a.cell, next: b.cell }));
    const entry = b ?? a;
    if (!entry || (a && b && !edited && !moved)) return [];
    return [{ id, entry, before: a, after: b, edited, moved }];
  });
}
