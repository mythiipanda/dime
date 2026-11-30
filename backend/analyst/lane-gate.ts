const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

export interface LaneGateOptions {
    maxInFlight: number;
    windowSize?: number;
    stormFraction?: number;
    pauseMs?: number;
    recoverAfter?: number;
    now?: () => number;
    onEvent?: (message: string) => void;
}

export class LaneGate {
    private target: number;
    private inFlight = 0;
    private queue: Array<() => void> = [];
    private pauseUntil = 0;
    private outcomes: boolean[] = [];
    private consecutiveSuccesses = 0;
    private spacingMs = 0;
    private lastSendStart = 0;
    private readonly windowSize: number;
    private readonly stormFraction: number;
    private readonly pauseMs: number;
    private readonly recoverAfter: number;
    private readonly now: () => number;
    private readonly onEvent: (message: string) => void;

    constructor(private readonly options: LaneGateOptions) {
        this.target = Math.max(1, Math.floor(options.maxInFlight));
        this.windowSize = Math.max(4, Math.floor(options.windowSize ?? 24));
        this.stormFraction = options.stormFraction ?? 0.4;
        this.pauseMs = Math.floor(options.pauseMs ?? 3000);
        this.recoverAfter = Math.max(1, Math.floor(options.recoverAfter ?? 8));
        this.now = options.now ?? (() => Date.now());
        this.onEvent = options.onEvent ?? (() => undefined);
    }

    get concurrencyTarget(): number {
        return this.target;
    }

    get activeInFlight(): number {
        return this.inFlight;
    }

    get throttleFraction(): number {
        if (this.outcomes.length === 0)
            return 0;
        return this.outcomes.filter(Boolean).length / this.outcomes.length;
    }

    get sendSpacingMs(): number {
        return this.spacingMs;
    }

    async acquire(): Promise<void> {
        for (;;) {
            const waitMs = this.pauseUntil - this.now();
            if (waitMs > 0) {
                await sleep(Math.min(waitMs, this.pauseMs) + Math.random() * 250);
                continue;
            }
            if (this.inFlight < this.target) {
                const gap = this.spacingMs - (this.now() - this.lastSendStart);
                if (gap > 0) {
                    await sleep(gap + Math.random() * Math.min(250, gap));
                    continue;
                }
                this.inFlight += 1;
                this.lastSendStart = this.now();
                return;
            }
            await new Promise<void>(resolve => this.queue.push(resolve));
        }
    }

    release(): void {
        this.inFlight = Math.max(0, this.inFlight - 1);
        this.queue.shift()?.();
    }

    recordOutcome(status: number): void {
        const throttled = status === 429 || status === 503;
        this.outcomes.push(throttled);
        if (this.outcomes.length > this.windowSize)
            this.outcomes.splice(0, this.outcomes.length - this.windowSize);
        if (throttled) {
            this.consecutiveSuccesses = 0;
            this.spacingMs = Math.min(this.spacingMs + 500, 5000);
            this.pauseUntil = Math.max(this.pauseUntil, this.now() + this.pauseMs + Math.floor(Math.random() * 500));
            if (this.outcomes.length >= Math.min(8, this.windowSize)) {
                const hits = this.outcomes.filter(Boolean).length;
                if (hits / this.outcomes.length >= this.stormFraction) {
                    const next = Math.max(1, Math.floor(this.target / 2));
                    if (next < this.target) {
                        this.onEvent(`storm detected (${hits}/${this.outcomes.length} throttled): concurrency target ${this.target} -> ${next}, new sends paused ~${Math.round(this.pauseMs / 1000)}s`);
                        this.target = next;
                    }
                }
            }
            return;
        }
        if (status >= 200 && status < 400) {
            this.consecutiveSuccesses += 1;
            this.spacingMs = Math.max(0, this.spacingMs - 250);
            if (this.consecutiveSuccesses >= this.recoverAfter && this.target < Math.max(1, Math.floor(this.options.maxInFlight))) {
                this.target += 1;
                this.consecutiveSuccesses = 0;
                this.onEvent(`lane recovered: concurrency target raised to ${this.target}`);
                this.queue.shift()?.();
            }
        }
    }
}

export function laneGateFromEnv(prefix: string, onEvent?: (message: string) => void): LaneGate | null {
    const raw = process.env[`${prefix}_MAX_IN_FLIGHT`];
    const max = raw === undefined ? 8 : Number(raw);
    if (!Number.isFinite(max) || max <= 0)
        return null;
    const num = (name: string, fallback: number | undefined) => {
        const value = process.env[`${prefix}_${name}`];
        if (value === undefined)
            return fallback;
        const parsed = Number(value);
        return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
    };
    return new LaneGate({
        maxInFlight: Math.floor(max),
        windowSize: num("WINDOW", undefined),
        stormFraction: num("STORM_FRACTION", undefined),
        pauseMs: num("PAUSE_MS", undefined),
        recoverAfter: num("RECOVER_AFTER", undefined),
        onEvent,
    });
}
