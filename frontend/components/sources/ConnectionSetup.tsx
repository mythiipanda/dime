"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ds/Button";
import { desktopApp, openDesktopConnections } from "@/lib/desktop";
import { connectionAccess, sourceLabels, type RemoteKind } from "@/lib/integrations";

type Access = Awaited<ReturnType<typeof connectionAccess>>;
type Status = "loading" | "unavailable" | "missing" | "ready";

export function useConnection(kind: RemoteKind | null, permission: "read" | "write") {
  const [access, setAccess] = useState<Access | null>();
  const [attempt, setAttempt] = useState(0);
  const enabled = kind !== null;
  function check() {
    setAccess(undefined);
    setAttempt(n => n + 1);
  }
  useEffect(() => {
    if (!enabled) {
      setAccess(undefined);
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    void connectionAccess(signal).then(
      result => { if (!signal.aborted) setAccess(result); },
      () => { if (!signal.aborted) setAccess(null); },
    );
    const updated = (event: Event) => {
      if ((event as CustomEvent).detail === "connectionsUpdated") check();
    };
    window.addEventListener("dime:command", updated);
    return () => {
      window.removeEventListener("dime:command", updated);
      controller.abort();
    };
  }, [enabled, attempt]);

  const status: Status = !kind ? "ready" : access === undefined ? "loading" : !access ? "unavailable"
    : access[kind][permission] ? "ready" : "missing";
  return { status, check, attempt };
}

export function ConnectionSetup({ kind, status, check, writing = false }: {
  kind: RemoteKind; status: Status; check: () => void; writing?: boolean;
}) {
  const service = sourceLabels[kind];
  const needed = writing ? "write" : "read";
  return <div className="grid min-w-0 gap-3 text-ui">
    <div role="status" className="grid gap-1">
      {status === "loading" ? <p className="text-ink-2">Checking connection settings…</p>
        : status === "unavailable" ? <p>Couldn’t check connections. Make sure Dime is running and try again.</p>
        : <p className="text-ink-2">{desktopApp
          ? `Add a ${service} ${needed} token in Connections.`
          : `Add a ${service} ${needed} token on the Dime host, then restart it.`}</p>}
    </div>
    {status !== "loading" && <div className="flex flex-wrap gap-2">
      {status === "missing" && (desktopApp
        ? <Button onClick={() => openDesktopConnections(kind)}>Open Connections</Button>
        : <Button asChild><a target="_blank" rel="noopener noreferrer" href="https://github.com/mythiipanda/dime/blob/main/INTEGRATIONS.md#configure-a-provider">Setup guide</a></Button>)}
      {(!desktopApp || status === "unavailable") && <Button variant="quiet" onClick={check}>Check again</Button>}
    </div>}
  </div>;
}
