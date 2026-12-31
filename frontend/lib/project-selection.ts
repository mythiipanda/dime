export function selectedProjectId(search?: string): string | undefined {
  if (typeof window === "undefined" && search === undefined) return;
  const id = new URLSearchParams(search ?? window.location.search).get("project");
  return id && /^[a-f0-9]{32}$/.test(id) ? id : undefined;
}
export const projectItemsChanged = "dime:project-items-changed";

export function notifyProjectItemsChanged() {
  if (typeof window !== "undefined" && selectedProjectId()) window.dispatchEvent(new window.Event(projectItemsChanged));
}
