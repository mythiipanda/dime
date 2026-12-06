"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ClipboardEvent, type DragEvent, type FormEvent, type KeyboardEvent } from "react";
import { ArrowUp, Check, ChevronDown, ChevronsUpDown, Paperclip, Plus, Square } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { cn } from "@/lib/utils";
import { EASE_OUT, SPRING_SWAP } from "@/lib/ease";
import { isTextLikeFile, looksTabular, makeAttachment, MAX_ATTACHMENTS, PASTE_AS_ATTACHMENT_CHARS, type ComposerAttachment } from "@/lib/attachments";
import { AUTO_MODEL_ID, modelCapability, tierLabel } from "@/lib/modelCapability";
import { QuietDetails } from "@/components/ds/QuietDetails";
import { AttachmentChip } from "./AttachmentChip";

function TierMeter({ tier }: { tier: 1 | 2 | 3 }) {
  const label = tierLabel(tier);
  return (
    <span className="model-tier" role="img" aria-label={label} title={label}>
      {[1, 2, 3].map(step => <span key={step} className={cn("model-tier-dot", step <= tier && "model-tier-dot-on")} />)}
    </span>
  );
}

const providerKeys: Record<string, string> = { gemini: "GEMINI_API_KEY (or GOOGLE_API_KEY)", nvidia: "NVIDIA_NIM_API_KEY", openrouter: "OPENROUTER_API_KEY", mistral: "MISTRAL_API_KEY", cerebras: "CEREBRAS_API_KEY", groq: "GROQ_API_KEY", agnes: "AGNES_API_KEY", reflection: "REFLECTION_API_KEY", inception: "INCEPTION_API_KEY" };

export type ModelOption = {
  id: string;
  label?: string;
  engine?: string;
  available?: boolean;
  custom?: boolean;
  probeError?: string;
  default?: boolean;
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
  starters?: { text: string; detail?: string }[];
  attachments?: ComposerAttachment[];
  onAttachmentsChange?: (attachments: ComposerAttachment[]) => void;
  inputRef?: { current: HTMLTextAreaElement | null };
};


function useAttachmentInput(
  attachments: ComposerAttachment[],
  onAttachmentsChange?: (attachments: ComposerAttachment[]) => void,
) {
  const attachmentSeq = useRef(0);
  const [dropActive, setDropActive] = useState(false);

  const addAttachments = useCallback((incoming: { name: string; content: string }[]) => {
    if (!onAttachmentsChange) return;
    const room = Math.max(0, MAX_ATTACHMENTS - attachments.length);
    if (!room) return;
    const additions = incoming.filter(item => item.content.trim().length > 0).slice(0, room).map(item => {
      attachmentSeq.current += 1;
      return makeAttachment(`att${Date.now()}-${attachmentSeq.current}`, item.name, item.content);
    });
    if (additions.length) onAttachmentsChange([...attachments, ...additions]);
  }, [attachments, onAttachmentsChange]);

  const addFiles = useCallback((files: { name: string; type: string; text: () => Promise<string> }[]) => {
    const textFiles = files.filter(isTextLikeFile);
    if (!textFiles.length) return;
    void Promise.all(textFiles.map(async file => ({ name: file.name, content: await file.text() }))).then(addAttachments);
  }, [addAttachments]);

  const paste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    if (!onAttachmentsChange) return;
    const files = Array.from(event.clipboardData?.files ?? []).filter(isTextLikeFile);
    if (files.length) {
      event.preventDefault();
      addFiles(files);
      return;
    }
    const text = event.clipboardData?.getData("text/plain") ?? "";
    if (!text) return;
    if (looksTabular(text) || text.length > PASTE_AS_ATTACHMENT_CHARS) {
      event.preventDefault();
      addAttachments([{ name: looksTabular(text) ? "Pasted data" : "Pasted text", content: text }]);
    }
  };

  const dragOver = (event: DragEvent) => {
    if (!onAttachmentsChange || !Array.from(event.dataTransfer?.types ?? []).includes("Files")) return;
    event.preventDefault();
    setDropActive(true);
  };

  const drop = (event: DragEvent) => {
    if (!onAttachmentsChange) return;
    const files = Array.from(event.dataTransfer?.files ?? []).filter(isTextLikeFile);
    setDropActive(false);
    if (!files.length) return;
    event.preventDefault();
    addFiles(files);
  };

  return { paste, dragOver, drop, dropActive, setDropActive, addFiles };
}

export function PromptBar({ value, onChange, onSend, onStop, busy, models, model, onModelChange, onRetry, modelError = false, providers, modelsLoading = false, starters = [], attachments = [], onAttachmentsChange, inputRef: externalInputRef }: PromptBarProps) {
  const reduceMotion = useReducedMotion() ?? false;
  const operatorDetails = process.env.NODE_ENV === "development";
  const autoSelected = model === AUTO_MODEL_ID;
  const selected = autoSelected ? { id: AUTO_MODEL_ID, label: "Auto" } : models.find(item => item.id === model && item.available !== false) ?? models.find(item => item.available !== false) ?? null;
  const canSend = value.trim().length > 0 && !busy && !modelsLoading && !!selected;
  const blocked = modelError || (!modelsLoading && !selected);
  const disabledReason = modelsLoading ? "Loading models" : modelError ? "Models are unavailable. Retry loading them" : !selected ? "Connect a model provider to send" : !value.trim() ? "Write a question to send" : undefined;
  const names = providers?.length ? providers : [...new Set(models.map(item => item.id.split(":")[0]))];
  const keys = (names.length ? names : ["gemini", "nvidia", "openrouter", "mistral", "cerebras"]).map(name => providerKeys[name]).filter(Boolean);
  const availableModels = models.filter(item => item.available !== false);
  const unavailableModels = models.filter(item => item.available === false);
  const ordered = useMemo(() => [...availableModels].sort((a, b) => Number(b.default ?? false) - Number(a.default ?? false) || (a.engine ?? "").localeCompare(b.engine ?? "") || a.id.localeCompare(b.id)), [models]);
  const navOptions = useMemo(() => ordered.length > 0 ? [{ id: AUTO_MODEL_ID, label: "Auto", available: true } as ModelOption, ...ordered] : ordered, [ordered]);
  const [open, setOpen] = useState(false);
  const [actionsOpen, setActionsOpen] = useState(false);
  const [sendOpen, setSendOpen] = useState(false);
  const [showUnavailable, setShowUnavailable] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const bindInputRef = useCallback((node: HTMLTextAreaElement | null) => {
    inputRef.current = node;
    if (externalInputRef) externalInputRef.current = node;
  }, [externalInputRef]);

  const { paste, dragOver, drop, dropActive, setDropActive, addFiles } = useAttachmentInput(attachments, onAttachmentsChange);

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
    const selectedIndex = Math.max(0, navOptions.findIndex(item => item.id === selected?.id));
    setActiveIndex(selectedIndex);
  }, [open, navOptions, selected?.id]);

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
        if (navOptions.length === 0) return 0;
        if (event.key === "Home") return 0;
        if (event.key === "End") return navOptions.length - 1;
        const delta = event.key === "ArrowDown" ? 1 : -1;
        return (index + delta + navOptions.length) % navOptions.length;
      });
    };
    document.addEventListener("keydown", moveFocus);
    return () => document.removeEventListener("keydown", moveFocus);
  }, [open, navOptions.length]);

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
        <div id="model-error-setup" className="prompt-setup" role="status">
          <p className="prompt-setup-copy">
            <strong>The model list didn't load, so Dime can't answer yet.</strong> Check that the backend is running, then retry.
          </p>
          <button type="button" onClick={onRetry} className="prompt-setup-action">Retry</button>
        </div>
      ) : !selected && !modelsLoading ? (
        <div id="provider-setup" className="prompt-setup" role="status">
          <div className="min-w-0 flex-1">
            <p className="prompt-setup-copy">
              <strong>Dime can't answer until a model provider is connected.</strong> Ask your administrator, or follow the setup instructions if you run Dime yourself.
            </p>
            {operatorDetails ? (
              <QuietDetails label="Operator setup">
                <p className="prompt-setup-copy">
                  Add one supported key to <code>backend/.env</code>: {keys.join(", ")}. Restart the Node analyst backend with <code>--env-file=.env</code>, then refresh this page.
                </p>
              </QuietDetails>
            ) : null}
          </div>
          <a href="https://github.com/mythiipanda/dime/blob/dev/README.md#quickstart" target="_blank" rel="noreferrer" className="prompt-setup-action">Setup instructions</a>
        </div>
      ) : null}
      <form className={cn("composer-shell", dropActive && "composer-shell-drop")} onSubmit={submit} aria-label="Ask Dime" onDragOver={dragOver} onDragLeave={event => { if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDropActive(false); }} onDrop={drop}>
        {dropActive ? <div className="composer-drop-hint" aria-hidden="true">Drop CSV or text to attach as context</div> : null}
        {attachments.length > 0 ? (
          <div className="composer-chips" aria-label="Attached context">
            {attachments.map(file => (
              <AttachmentChip key={file.id} file={file} onRemove={() => onAttachmentsChange?.(attachments.filter(item => item.id !== file.id))} />
            ))}
          </div>
        ) : null}
        <textarea
          ref={bindInputRef}
          value={value}
          onChange={event => onChange(event.target.value)}
          onKeyDown={keyDown}
          onPaste={paste}
          rows={1}
          enterKeyHint="send"
          className="composer-input"
          placeholder="Ask Dime"
          aria-label="Message Dime"
          disabled={blocked}
          aria-describedby={modelError ? "model-error-setup" : blocked ? "provider-setup" : undefined}
        />
        {onAttachmentsChange ? (
          <input
            ref={fileInputRef}
            type="file"
            hidden
            multiple
            accept=".csv,.tsv,.txt,.md,text/csv,text/plain"
            aria-hidden="true"
            tabIndex={-1}
            onChange={event => {
              addFiles(Array.from(event.target.files ?? []));
              event.target.value = "";
            }}
          />
        ) : null}
        <div className="composer-actions">
          <div className="composer-left-actions">
            <Popover open={actionsOpen} onOpenChange={setActionsOpen}>
              <PopoverTrigger asChild>
                <button type="button" className="composer-icon" aria-label="Composer actions" title="Composer actions">
                  <Plus aria-hidden="true" className="size-4" />
                </button>
              </PopoverTrigger>
              <PopoverContent side="top" align="start" sideOffset={8} collisionPadding={12} className="w-72 max-w-[calc(100vw-24px)] rounded-2xl border-line bg-surface p-2 shadow-overlay">
                <div className="grid gap-0.5" role="group" aria-label="Composer actions">
                  {onAttachmentsChange ? (
                    <button type="button" className="composer-menu-row" disabled={attachments.length >= MAX_ATTACHMENTS} onClick={() => {
                      setActionsOpen(false);
                      fileInputRef.current?.click();
                    }}>
                      <Paperclip aria-hidden="true" className="size-4 shrink-0 text-ink-3" />
                      <span className="min-w-0 flex-1 text-left">
                        <span className="block font-medium text-ink">Attach CSV or text</span>
                        {attachments.length >= MAX_ATTACHMENTS ? <span className="mt-0.5 block text-meta text-ink-2">Attachment limit reached</span> : null}
                      </span>
                    </button>
                  ) : null}
                  {starters.slice(0, 3).map(starter => (
                    <button key={starter.text} type="button" className="composer-menu-row" onClick={() => {
                      onChange(starter.text);
                      setActionsOpen(false);
                      inputRef.current?.focus();
                    }}>
                      <span className="min-w-0 flex-1 text-left">
                        <span className="block truncate font-medium text-ink">{starter.text}</span>
                        {starter.detail ? <span className="mt-0.5 block text-meta text-ink-2">{starter.detail}</span> : null}
                      </span>
                    </button>
                  ))}
                  <button type="button" className="composer-menu-row" disabled={!value} onClick={() => {
                    onChange("");
                    setActionsOpen(false);
                    inputRef.current?.focus();
                  }}>
                    <span className="min-w-0 flex-1 text-left font-medium text-ink">Clear draft</span>
                  </button>
                </div>
              </PopoverContent>
            </Popover>
          </div>
          <div className="composer-right-actions">
            <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger asChild>
              <button type="button" className="composer-model" aria-label={`${selected?.label ?? (modelsLoading ? "Loading models…" : "No model configured")} — choose model`} disabled={models.length === 0} title={selected?.label ?? "Choose model"}>
                <span className="composer-model-label">{selected?.label ?? (modelsLoading ? "Loading models…" : "No model configured")}</span>
                <ChevronsUpDown aria-hidden="true" className="size-3.5 shrink-0 text-ink-3" />
              </button>
            </PopoverTrigger>
            <PopoverContent side="top" align="end" sideOffset={8} collisionPadding={12} className="w-80 max-w-[calc(100vw-24px)] rounded-2xl border-line bg-surface p-2 shadow-overlay">
              <div role="listbox" aria-label="Available models" className="grid max-h-[min(60dvh,22rem)] gap-0.5 overflow-y-auto overscroll-contain">
                {navOptions.map((item, index) => {
                  if (item.id === AUTO_MODEL_ID) {
                    return (
                      <button
                        key={item.id}
                        ref={node => { optionRefs.current[index] = node; }}
                        type="button"
                        role="option"
                        aria-selected={autoSelected}
                        tabIndex={index === activeIndex ? 0 : -1}
                        className="composer-model-option"
                        onClick={() => pick(item)}
                      >
                        <span className="min-w-0 flex-1 text-left">
                          <span className="flex items-center gap-2">
                            <span className="truncate font-medium text-ink">Auto</span>
                          </span>
                          <span className="mt-0.5 block text-meta text-ink-2">Uses the default connected provider</span>
                        </span>
                        <Check aria-hidden="true" className={cn("size-4 shrink-0 text-accent-ink", !autoSelected && "invisible")} />
                      </button>
                    );
                  }
                  const provider = item.engine ?? item.id.split(":")[0] ?? "model";
                  const chosen = item.id === selected?.id;
                  const title = item.label ?? item.id.replace(/^[^:]+:/, "");
                  const capability = item.custom ? null : modelCapability(item.id);
                  return (
                    <button
                      key={item.id}
                      ref={node => { optionRefs.current[index] = node; }}
                      type="button"
                      role="option"
                      aria-selected={chosen}
                      tabIndex={index === activeIndex ? 0 : -1}
                      className="composer-model-option"
                      onClick={() => pick(item)}
                    >
                      <span className="min-w-0 flex-1 text-left">
                        <span className="flex items-center gap-2">
                          <span className="truncate font-medium text-ink">{title}</span>
                          {item.default ? <span className="shrink-0 text-meta text-ink-3">Recommended</span> : null}
                        </span>
                        <span className="mt-0.5 block text-meta text-ink-2">{item.custom ? "custom endpoint" : `${provider} · ${capability!.descriptor}`}</span>
                      </span>
                      {capability ? <TierMeter tier={capability.tier} /> : null}
                      <Check aria-hidden="true" className={cn("size-4 shrink-0 text-accent-ink", !chosen && "invisible")} />
                    </button>
                  );
                })}
              </div>
              {unavailableModels.length > 0 ? (
                <div className="mt-1 border-t border-line pt-1">
                  <button type="button" className="composer-model-option w-full" aria-expanded={showUnavailable} onClick={() => setShowUnavailable(value => !value)}>
                    <span className="min-w-0 flex-1 text-left text-meta text-ink-3">{showUnavailable ? "Hide" : "Show"} {unavailableModels.length} unavailable {unavailableModels.length === 1 ? "provider" : "providers"}</span>
                    <ChevronsUpDown aria-hidden="true" className="size-3.5 shrink-0 text-ink-3" />
                  </button>
                  {showUnavailable ? (
                    <div className="grid gap-0.5">
                      {unavailableModels.map(item => {
                        const provider = item.engine ?? item.id.split(":")[0] ?? "model";
                        return (
                          <div key={item.id} className="composer-model-option opacity-50" aria-disabled="true">
                            <span className="min-w-0 flex-1 text-left">
                              <span className="block truncate font-medium text-ink">{item.label ?? item.id.replace(/^[^:]+:/, "")}</span>
                              <span className="mt-0.5 block text-meta text-ink-2">{item.custom ? "custom endpoint" : provider}{item.probeError ? ` · ${item.probeError}` : " · unavailable"}</span>
                            </span>
                          </div>
                        );
                      })}
                      {operatorDetails ? (
                        <p className="px-2 pb-1 pt-1 text-meta text-ink-3">
                          Unavailable providers activate in <code>backend/.env</code> (see <code>.env.example</code>) and a backend restart. Any OpenAI-compatible endpoint can join the list — set <code>DIME_CUSTOM_ENDPOINTS</code> with its label, base URL, API key, and model.
                        </p>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              ) : null}
            </PopoverContent>
            </Popover>
          <div className="composer-send-cluster" title={busy ? undefined : disabledReason}>
            <span className="relative flex">
              <button
                type={busy ? "button" : "submit"}
                className="composer-send"
                disabled={!busy && !canSend}
                aria-label={busy ? "Stop response" : "Send message"}
                title={busy ? "Stop response" : disabledReason}
                aria-describedby={!busy && !modelsLoading && modelError ? "model-error-setup" : !busy && !modelsLoading && !selected ? "provider-setup" : undefined}
                onClick={busy ? onStop : undefined}
              >
                <AnimatePresence initial={false}>
                  <motion.span
                    key={busy ? "stop" : "send"}
                    initial={reduceMotion ? { opacity: 1 } : { opacity: 0, y: 3, scale: 0.8, filter: "blur(2px)" }}
                    animate={{ opacity: 1, y: 0, scale: 1, filter: "blur(0px)" }}
                    exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: -3, scale: 0.8, filter: "blur(2px)" }}
                    transition={reduceMotion ? { duration: 0 } : SPRING_SWAP}
                    className="grid place-items-center"
                  >
                    {busy ? <Square aria-hidden="true" className="size-3.5 fill-current" /> : <ArrowUp aria-hidden="true" className="size-4" />}
                  </motion.span>
                </AnimatePresence>
              </button>
              <AnimatePresence>
                {busy ? (
                  <motion.svg
                    key="working"
                    aria-hidden="true"
                    viewBox="0 0 40 40"
                    initial={{ opacity: 0, scale: reduceMotion ? 1 : 0.9 }}
                    animate={{ opacity: 1, scale: 1, rotate: reduceMotion ? 0 : 360 }}
                    exit={{ opacity: 0, transition: { duration: 0.15, ease: EASE_OUT } }}
                    transition={{
                      opacity: { duration: 0.2, ease: EASE_OUT },
                      scale: { duration: 0.2, ease: EASE_OUT },
                      rotate: { duration: 1, ease: "linear", repeat: Number.POSITIVE_INFINITY },
                    }}
                    className="pointer-events-none absolute -inset-1 size-10 text-accent"
                  >
                    <circle cx="20" cy="20" r="19" fill="none" stroke="currentColor" strokeOpacity={0.15} strokeWidth={1.5} />
                    <circle cx="20" cy="20" r="19" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeDasharray="30 90" />
                  </motion.svg>
                ) : null}
              </AnimatePresence>
            </span>
            <Popover open={sendOpen} onOpenChange={setSendOpen}>
              <PopoverTrigger asChild>
                <button type="button" className="composer-send-menu" aria-label="Send options" title="Send options">
                  <ChevronDown aria-hidden="true" className="size-4" />
                </button>
              </PopoverTrigger>
              <PopoverContent side="top" align="end" sideOffset={8} collisionPadding={12} className="w-64 max-w-[calc(100vw-24px)] rounded-2xl border-line bg-surface p-2 shadow-overlay">
                <div className="grid gap-0.5" role="group" aria-label="Send options">
                  <button type="button" className="composer-menu-row" disabled={!value.trim() || (!busy && !canSend)} onClick={() => {
                    setSendOpen(false);
                    submit();
                  }}>
                    <span className="min-w-0 flex-1 text-left">
                      <span className="block font-medium text-ink">{busy ? "Queue follow-up" : "Send message"}</span>
                      <span className="mt-0.5 block text-meta text-ink-2">Enter</span>
                    </span>
                  </button>
                  <div className="composer-menu-hint">
                    <span className="block font-medium text-ink">New line</span>
                    <span className="mt-0.5 block text-meta text-ink-2">Shift + Enter</span>
                  </div>
                  {busy ? (
                    <button type="button" className="composer-menu-row" onClick={() => {
                      setSendOpen(false);
                      onStop();
                    }}>
                      <span className="min-w-0 flex-1 text-left font-medium text-ink">Stop response</span>
                    </button>
                  ) : null}
                </div>
              </PopoverContent>
            </Popover>
          </div>
          </div>
        </div>
      </form>
    </div>
  );
}
