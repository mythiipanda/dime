"use client";

import { useCallback, useEffect, useState } from "react";
import { loadProjects, saveProject, type Project } from "@/lib/analyst-projects";
import { projectItemsChanged, selectedProjectId } from "@/lib/project-selection";
import { BACKEND } from "@/lib/chat";
import { shellUrl } from "@/lib/shell-navigation";

const lastProject = "dime.lastProject";

export function useProjects(enabled: boolean, locationKey: string) {
  const [projects, setProjects] = useState<Project[]>([]);
  const [preferred, setPreferred] = useState<string>();
  const [importsOnly, setImportsOnly] = useState(false);
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const reload = useCallback(() => setRefresh(n => n + 1), []);
  const requested = selectedProjectId(locationKey);
  const current = enabled ? projects.find(item => item.id === (requested ?? preferred)) ?? (requested ? undefined : projects[0]) : undefined;
  const missing = enabled && requested && projects.length > 0 && !current;

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    void fetch(`${BACKEND}/api/health`, { signal: controller.signal }).then(async response => {
      const health = response.ok && await response.json();
      if (health && !controller.signal.aborted) setImportsOnly(health.imports_only === true);
    }).catch(() => {});
    window.addEventListener(projectItemsChanged, reload);
    return () => {
      controller.abort();
      window.removeEventListener(projectItemsChanged, reload);
    };
  }, [enabled, reload]);

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    setError("");
    setPreferred(window.localStorage.getItem(lastProject) ?? undefined);
    loadProjects(controller.signal).then(items => {
      if (!controller.signal.aborted) setProjects(items);
    }).catch(() => {
      if (!controller.signal.aborted) setError("Couldn't load projects. Check the connection to your Dime server.");
    });
    return () => controller.abort();
  }, [enabled, refresh]);

  useEffect(() => {
    if (!current) return;
    const url = new URL(window.location.href);
    url.searchParams.set("project", current.id);
    window.history.replaceState(window.history.state, "", url);
    window.localStorage.setItem(lastProject, current.id);
    setPreferred(current.id);
  }, [current, locationKey]);

  const choose = (project: Project) => {
    const url = shellUrl(window.location.href, "project");
    url.searchParams.set("project", project.id);
    url.searchParams.delete("thread");
    window.history.pushState({}, "", url);
    window.dispatchEvent(new window.PopStateEvent("popstate"));
  };

  const save = async (name: string, projectId?: string) => {
    const saved = await saveProject(name, projectId);
    setProjects(items => projectId ? items.map(item => item.id === projectId ? saved : item) : [...items, saved]);
    if (!projectId) choose(saved);
  };

  return { current, projects, importsOnly, error: missing ? "This project is unavailable. Choose another project to continue." : error, reload, choose, save };
}

export type ProjectIndex = ReturnType<typeof useProjects>;
