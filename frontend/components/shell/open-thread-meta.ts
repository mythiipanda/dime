import { useEffect, useRef, useState } from "react";
import { getThreadMeta, type ThreadInfo } from "../../lib/api";

export function useOpenThreadMeta(thread: string, threads: ThreadInfo[]): ThreadInfo | undefined {
  const metaRef = useRef(new Map<string, ThreadInfo>());
  const lookupAttemptsRef = useRef(new Set<string>());
  const mountedRef = useRef(true);
  const [, setMetaVersion] = useState(0);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);
  useEffect(() => {
    for (const item of threads) metaRef.current.set(item.id, item);
  }, [threads]);
  useEffect(() => {
    if (!thread || threads.some(item => item.id === thread) || lookupAttemptsRef.current.has(thread)) return;
    lookupAttemptsRef.current.add(thread);
    void getThreadMeta(thread).then(meta => {
      if (!meta) return;
      metaRef.current.set(thread, meta);
      if (mountedRef.current) setMetaVersion(value => value + 1);
    }).catch(() => {});
  }, [thread, threads]);
  return threads.find(item => item.id === thread) ?? metaRef.current.get(thread);
}
