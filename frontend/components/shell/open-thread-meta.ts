import { useEffect, useRef, useState } from "react";
import { getRuns, type ThreadInfo } from "../../lib/api";

export function useOpenThreadMeta(thread: string, threads: ThreadInfo[]): ThreadInfo | undefined {
  const metaRef = useRef(new Map<string, ThreadInfo>());
  const lookupAttemptsRef = useRef(new Set<string>());
  const [, setMetaVersion] = useState(0);
  useEffect(() => {
    for (const item of threads) metaRef.current.set(item.id, item);
  }, [threads]);
  useEffect(() => {
    if (!thread || threads.some(item => item.id === thread) || metaRef.current.has(thread) || lookupAttemptsRef.current.has(thread)) return;
    lookupAttemptsRef.current.add(thread);
    let cancelled = false;
    void getRuns(thread).then(runs => {
      if (cancelled || !runs.length) return;
      const first = runs[0];
      const last = runs[runs.length - 1];
      const title = first.question.replace(/\s+/g, " ").trim().slice(0, 80);
      if (!title) return;
      metaRef.current.set(thread, { id: thread, title, updated: last.created_at, turns: runs.length });
      setMetaVersion(value => value + 1);
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [thread, threads]);
  return threads.find(item => item.id === thread) ?? metaRef.current.get(thread);
}
