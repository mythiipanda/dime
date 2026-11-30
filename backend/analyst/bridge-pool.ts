import { connectPythonTools, type PythonToolsOptions } from "./python-tools.js";

type Bridge = Awaited<ReturnType<typeof connectPythonTools>>;

const inflight = new Map<string, Promise<Bridge>>();

let prefetchEnabled = false;

export function enableBridgePrefetch(): void {
    prefetchEnabled = true;
}

function poolKey(options: PythonToolsOptions): string {
    return `${options.python}|${options.cwd}|${options.env.DIME_WAREHOUSE ?? ""}`;
}

export function prefetchPythonTools(options: PythonToolsOptions, connect: typeof connectPythonTools = connectPythonTools): void {
    if (!prefetchEnabled)
        return;
    const key = poolKey(options);
    if (inflight.has(key))
        return;
    const pending = connect(options);
    inflight.set(key, pending);
    pending.catch(() => {
        if (inflight.get(key) === pending)
            inflight.delete(key);
    });
}

export async function acquirePythonTools(options: PythonToolsOptions, connect: typeof connectPythonTools = connectPythonTools): Promise<Bridge> {
    const key = poolKey(options);
    const pending = inflight.get(key);
    if (pending) {
        inflight.delete(key);
        try {
            return await pending;
        }
        catch {
        }
    }
    return connect(options);
}

export function prefetchedBridgeCount(): number {
    return inflight.size;
}

export async function closeIdlePrefetches(): Promise<void> {
    const pending = [...inflight.values()];
    inflight.clear();
    await Promise.all(pending.map(p => p.then(bridge => bridge.close()).catch(() => undefined)));
}
