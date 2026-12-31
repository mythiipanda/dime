import { toolDraftScope } from "./tool-draft-scope";

type Part = "chat-draft" | "chat-continuity" | "workflow-draft";

export function threadStorage(part: Part, thread: string) {
  const scope = toolDraftScope();
  if (scope === null) return null;
  const suffix = thread || "new";
  const legacy = `dime.${part}:${suffix}`;
  const key = `dime.${part}${scope}:${suffix}`;
  const store = window.localStorage;
  return {
    key, scoped: !!scope,
    read: () => store.getItem(key) ?? (scope ? store.getItem(legacy) : null),
    write(value: string | null) {
      if (value === null) store.removeItem(key);
      else store.setItem(key, value);
      if (scope) store.removeItem(legacy);
    },
  };
}
