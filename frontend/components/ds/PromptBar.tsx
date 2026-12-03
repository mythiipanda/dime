"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { ArrowUp, Check, ChevronsUpDown, Square } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

const providerKeys: Record<string, string> = { gemini: "GEMINI_API_KEY (or GOOGLE_API_KEY)", nvidia: "NVIDIA_NIM_API_KEY", openrouter: "OPENROUTER_API_KEY", mistral: "MISTRAL_API_KEY", cerebras: "CEREBRAS_API_KEY", groq: "GROQ_API_KEY", agnes: "AGNES_API_KEY", reflection: "REFLECTION_API_KEY", inception: "INCEPTION_API_KEY" };

export type ModelOption = {
  id: string;
  label?: string;
  engine?: string;
  available?: boolean;
  custom?: boolean;
  probeError?: string;
};

export type PromptBarProps = {
  value: string;
  onChange: (value: string) => void;
  onSend: (text: string) => void;
  onStop: () => void;
  busy: boolean;
  models: ModelOption[];
  model: string | null;
  onModelChange: (id: string) => void;
  onRetry: () => void;
  modelError?: boolean;
  providers?: string[];
  modelsLoading?: boolean;
};

export function PromptBar({ value, onChange, onSend, onStop, busy, models, model, onModelChange, onRetry, modelError = false, providers, modelsLoading = false }: PromptBarProps) {
  const selected = models.find(item => item.id === model && item.available !== false) ?? models.find(item => item.available !== false) ?? null;
  const canSend = value.trim().length > 0 && !busy && !modelsLoading && !!selected;
  const disabledReason = modelsLoading ? "Loading models" : modelError ? "Models are unavailable. Retry loading them" : !selected ? "Connect a model provider to send" : !value.trim() ? "Write a question to send" : undefined;
  const names = providers?.length ? providers : [...new Set(models.map(item => item.id.split(":")[0]))];
  const keys = (names.length ? names : ["gemini", "nvidia", "openrouter", "mistral", "cerebras"]).map(name => providerKeys[name]).filter(Boolean);
  const ordered = [...models.filter(item => item.available !== false), ...models.filter(item => item.available === false)];
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const autosize = useCallback(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    const styles = typeof getComputedStyle === "function" ? getComputedStyle(el) : null;
    const line = styles ? Number.parseFloat(styles.lineHeight) || 22 : 22;
    const paddingY = styles ? (Number.parseFloat(styles.paddingTop) || 0) + (Number.parseFloat(styles.paddingBottom) || 0) : 0;
    const next = Math.min(el.scrollHeight, line * 7 + paddingY);
    el.style.height = `${next}px`;
    el.style.overflowY = el.scrollHeight > next + 1 ? "auto" : "hidden";
  }, []);

  useEffect(() => {
    autosize();
  }, [value, autosize]);

  useEffect(() => {
    if (!open) return;
    const selectedIndex = Math.max(0, ordered.findIndex(item => item.id === selected?.id));
    setActiveIndex(selectedIndex);
  }, [open, ordered, selected?.id]);

  useEffect(() => {
    if (!open) return;
    optionRefs.current[activeIndex]?.focus();
  }, [open, activeIndex]);

  useEffect(() => {
    if (!open) return;
    const moveFocus = (event: globalThis.KeyboardEvent) => {
      if (!rootRef.current?.isConnected) return;
      if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      setActiveIndex(index => {
        if (ordered.length === 0) return 0;
        if (event.key === "Home") return 0;
        if (event.key === "End") return ordered.length - 1;
        const delta = event.key === "ArrowDown" ? 1 : -1;
        return (index + delta + ordered.length) % ordered.length;
      });
    };
    document.addEventListener("keydown", moveFocus);
    return () => document.removeEventListener("keydown", moveFocus);
  }, [open, ordered.length]);

  useEffect(() => () => {
    const el = inputRef.current;
    if (el) {
      el.style.height = "";
      el.style.overflowY = "";
    }
  }, []);

  const submit = (event?: FormEvent) => {
    event?.preventDefault();
    if (canSend || (busy && value.trim().length > 0)) onSend(value);
  };

  const keyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      submit();
    }
  };

  const pick = (item: ModelOption) => {
    if (item.available === false) return;
    onModelChange(item.id);
    setOpen(false);
    inputRef.current?.focus();
  };

  return (
    <div ref={rootRef} className="prompt-bar">
      {modelError ? (
        <div className="prompt-setup" role="status">
          <p className="prompt-setup-copy">
            <strong>Models are unavailable.</strong> Dime could not load the model list. Check that the analyst backend is running, then retry.
          </p>
          <button type="button" onClick={onRetry} className="prompt-setup-action">Retry model loading</button>
        </div>
      ) : !selected && !modelsLoading ? (
        <div id="provider-setup" className="prompt-setup" role="status">
          <p className="prompt-setup-copy">
            <strong>No models are configured.</strong> Add one supported key to <code>backend/.env</code>: {keys.join(", ")}. Restart the Node analyst backend with <code>--env-file=.env</code>, then refresh this page.
          </p>
          <a href="https://github.com/mythiipanda/dime/blob/dev/README.md#quickstart" target="_blank" rel="noreferrer" className="prompt-setup-action">Setup instructions</a>
        </div>
      ) : null}
      <form className="composer-shell" onSubmit={submit} aria-label="Ask Dime">
        <textarea
          ref={inputRef}
          value={value}
          onChange={event => onChange(event.target.value)}
          onKeyDown={keyDown}
          rows={1}
          enterKeyHint="send"
          className="composer-input"
          placeholder="Compare Celtics five-man lineups with Porziņģis on and off the floor"
          aria-label="Message Dime"
        />
        <div className="composer-actions">
          <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger asChild>
              <button type="button" className="composer-model" aria-label={`${selected?.label ?? (modelsLoading ? "Loading models…" : "No model configured")} — choose model`} disabled={models.length === 0} title={selected?.label ?? "Choose model"}>
                <span className="composer-model-label">{selected?.label ?? (modelsLoading ? "Loading models…" : "No model configured")}</span>
                <ChevronsUpDown aria-hidden="true" className="size-3.5 shrink-0 text-ink-3" />
              </button>
            </PopoverTrigger>
            <PopoverContent side="top" align="start" sideOffset={8} collisionPadding={12} className="w-80 rounded-2xl border-line bg-surface p-2 shadow-overlay">
              <div role="listbox" aria-label="Available models" className="grid gap-0.5">
                {ordered.map((item, index) => {
                  const unavailable = item.available === false;
                  const provider = item.engine ?? item.id.split(":")[0] ?? "model";
                  const chosen = item.id === selected?.id;
                  const firstUnavailable = unavailable && index > 0 && ordered[index - 1].available !== false;
                  return (
                    <button
                      key={item.id}
                      ref={node => { optionRefs.current[index] = node; }}
                      type="button"
                      role="option"
                      aria-selected={chosen}
                      aria-disabled={unavailable || undefined}
                      tabIndex={index === activeIndex ? 0 : -1}
                      className={cn("composer-model-option", unavailable && "opacity-50", firstUnavailable && "mt-1 border-t border-line pt-1")}
                      onClick={() => pick(item)}
                    >
                      <span className="min-w-0 flex-1 text-left">
                        <span className="block truncate font-medium text-ink">{item.label ?? item.id}</span>
                        <span className="mt-0.5 block text-meta text-ink-2">{item.custom ? "custom endpoint" : provider}{unavailable ? (item.probeError ? ` · ${item.probeError}` : " · unavailable") : ""}</span>
                      </span>
                      <Check aria-hidden="true" className={cn("size-4 shrink-0 text-accent-ink", !chosen && "invisible")} />
                    </button>
                  );
                })}
              </div>
              {ordered.some(item => item.available === false) ? (
                <p className="mt-1 border-t border-line px-2 pt-2 text-meta text-ink-3">
                  Unavailable providers activate in <code>backend/.env</code> (see <code>.env.example</code>) and a backend restart. Any OpenAI-compatible endpoint can join the list — set <code>DIME_CUSTOM_ENDPOINTS</code> with its label, base URL, API key, and model.
                </p>
              ) : null}
            </PopoverContent>
          </Popover>
          <button
            type={busy ? "button" : "submit"}
            className="composer-send"
            disabled={!busy && !canSend}
            aria-label={busy ? "Stop response" : "Send message"}
            title={busy ? "Stop response" : disabledReason}
            aria-describedby={!busy && !selected && !modelsLoading && !modelError ? "provider-setup" : undefined}
            onClick={busy ? onStop : undefined}
          >
            {busy ? <Square aria-hidden="true" className="size-3.5 fill-current" /> : <ArrowUp aria-hidden="true" className="size-4" />}
          </button>
        </div>
      </form>
    </div>
  );
}
