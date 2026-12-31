import { getClientId } from "./api";
import { selectedProjectId } from "./project-selection";

// A pending project must never read or write the legacy unscoped keys.
export function toolDraftScope(projectId: string | null | undefined = selectedProjectId()) {
  if (projectId === null) return null;
  if (!projectId) return "";
  try {
    return `:${getClientId()}:${projectId}`;
  } catch {
    return null;
  }
}
