"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ClipboardEvent, type DragEvent, type FormEvent, type KeyboardEvent } from "react";
import { ArrowUpIcon, ArrowUpRightIcon, SpinnerGapIcon, ListPlusIcon, CheckIcon, CaretDownIcon, PaperclipIcon, PlusIcon, SquareIcon } from "@phosphor-icons/react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { cn } from "@/lib/utils";
import { desktopApp, openDesktopSettings } from "@/lib/desktop";
import { Button } from "@/components/motion/button/base";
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
  compactSetup?: boolean;
  sourcePicker?: React.ReactNode;
  value: string;
  onChange: (value: string) => void;
  onSend: (text: string) => void;
  onStop: () => void;
  stopping?: boolean;
  queueFull?: boolean;
  busy: boolean;
  streaming?: boolean;
  models: ModelOption[];
  model: string | null;
  onModelChange: (id: string) => void;
  onRetry: () => void;
  replay?: boolean;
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

function useModelNavigation(open: boolean, navOptions: ModelOption[], selectedId?: string) {
  const [activeIndex, setActiveIndex] = useState(0);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => {
    if (!open) return;
    const selectedIndex = Math.max(0, navOptions.findIndex(item => item.id === selectedId));
    setActiveIndex(selectedIndex);
  }, [open, navOptions, selectedId]);

  useEffect(() => {
    if (!open) return;
    optionRefs.current[activeIndex]?.focus();
  }, [open, activeIndex]);

  function moveFocus(event: KeyboardEvent<HTMLDivElement>) {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    setActiveIndex(index => {
      if (event.key === "Home") return 0;
      if (event.key === "End") return navOptions.length - 1;
      const delta = event.key === "ArrowDown" ? 1 : -1;
      return (index + delta + navOptions.length) % navOptions.length;
    });
  }

  return { activeIndex, optionRefs, moveFocus };
}

function ModelSetup({ offline, onCheck }: { offline?: ModelOption; onCheck: () => void }) {
  return (
    <div className="grid gap-2 p-3 text-ui">
      <p className="font-semibold wrap-anywhere">{offline ? `${offline.label} is unavailable` : "Connect a model to send questions"}</p>
      <p className="text-ink-2">{offline
        ? "Check that your model server is running, then try again. Your draft stays here."
        : "Add a provider to your Dime server, then restart it and check the connection."}</p>
      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <a href="https://github.com/mythiipanda/dime#connect-a-model" target="_blank" rel="noreferrer" className="prompt-setup-link">Setup guide <ArrowUpRightIcon size={16} aria-hidden="true" /></a>
        <Button type="button" size="sm" variant="secondary" onClick={onCheck}>Check connection</Button>
      </div>
    </div>
  );
}

export function PromptBar({ compactSetup, sourcePicker, value, onChange, onSend, onStop, stopping = false, queueFull = false, busy, streaming, models, model, onModelChange, onRetry, replay = false, modelError = false, providers, modelsLoading = false, starters = [], attachments = [], onAttachmentsChange, inputRef: externalInputRef }: PromptBarProps) {
  const reduceMotion = useReducedMotion() ?? false;
  const operatorDetails = process.env.NODE_ENV === "development";
  const sampleChat = operatorDetails && <a href="/ask?replay=sample" className="prompt-setup-action">Try a sample chat</a>;
  const autoSelected = model === AUTO_MODEL_ID;
  const availableModels = models.filter(item => item.available !== false);
  const selected = replay ? { id: "replay", label: "Sample answers" }
    : autoSelected && availableModels.length ? { id: AUTO_MODEL_ID, label: "Auto" }
    : model ? availableModels.find(item => item.id === model) : availableModels[0];
  const chooseAgain = !modelsLoading && !modelError && !selected && availableModels.length > 0;
  const setup = (compactSetup || desktopApp) && !modelsLoading && !modelError && !selected && !chooseAgain;
  const modelLabel = selected?.label ?? (modelsLoading ? "Loading models…" : setup ? "Connect model" : chooseAgain ? "Choose model" : "No model");
  const liveResponse = streaming ?? busy;
  const canSend = value.trim().length > 0 && !busy && !modelsLoading && !modelError && !!selected;
  const blocked = modelError || (!modelsLoading && !selected);
  const disabledReason = modelsLoading ? "Loading models" : modelError ? "Models are unavailable. Retry loading them" : chooseAgain ? "Choose a different model to send" : !selected ? "Connect a model provider to send" : !value.trim() ? "Write a question to send" : undefined;
  const names = providers?.length ? providers : [...new Set(models.map(item => item.id.split(":")[0]))];
  const keys = (names.length ? names : ["gemini", "nvidia", "openrouter", "mistral", "cerebras"]).map(name => providerKeys[name]).filter(Boolean);
  const unavailableModels = models.filter(item => item.available === false);
  const unavailableProviderCount = new Set(unavailableModels.map(item => item.engine ?? item.id.split(":")[0])).size;
  const ordered = useMemo(() => [...availableModels].sort((a, b) => Number(b.default ?? false) - Number(a.default ?? false) || (a.engine ?? "").localeCompare(b.engine ?? "") || a.id.localeCompare(b.id)), [models]);
  const navOptions = useMemo(() => ordered.length > 0 ? [{ id: AUTO_MODEL_ID, label: "Auto", available: true } as ModelOption, ...ordered] : ordered, [ordered]);
  const [open, setOpen] = useState(false);
  const [actionsOpen, setActionsOpen] = useState(false);
  const [showUnavailable, setShowUnavailable] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const insertFocusPending = useRef(false);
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

  const { activeIndex, optionRefs, moveFocus } = useModelNavigation(open, navOptions, selected?.id);

  useEffect(() => () => {
    const el = inputRef.current;
    if (el) {
      el.style.height = "";
      el.style.overflowY = "";
    }
  }, []);

  const submit = (event?: FormEvent) => {
    event?.preventDefault();
    if (stopping) return;
    if (setup && desktopApp && value.trim()) openDesktopSettings();
    else if ((setup || chooseAgain) && value.trim()) setOpen(true);
    else if (canSend || (liveResponse && value.trim().length > 0)) onSend(value);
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
    <div className="prompt-bar">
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
          placeholder={replay ? "Send a message to play the next example" : compactSetup ? "Ask Dime about this project…" : "Ask about a player, team or trade"}
          aria-label="Message Dime"
          disabled={blocked && !setup && !chooseAgain}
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
                <Button variant="ghost" size="icon" className="composer-icon" aria-label="Composer actions" title="Composer actions">
                  <PlusIcon aria-hidden="true" size={20} />
                </Button>
              </PopoverTrigger>
              <PopoverContent side="top" align="start" sideOffset={8} collisionPadding={12} className="w-72 max-w-[calc(100vw-24px)] rounded-card border-line bg-surface p-2 shadow-overlay" onCloseAutoFocus={event => {
                if (!insertFocusPending.current) {
                  if (document.activeElement === inputRef.current) event.preventDefault();
                  return;
                }
                event.preventDefault();
                insertFocusPending.current = false;
                const el = inputRef.current;
                if (!el) return;
                el.focus();
                el.setSelectionRange(el.value.length, el.value.length);
              }}>
                <div className="grid gap-0" role="group" aria-label="Composer actions">
                  {onAttachmentsChange ? (
                    <button type="button" className="composer-menu-row" disabled={attachments.length >= MAX_ATTACHMENTS} onClick={() => {
                      setActionsOpen(false);
                      fileInputRef.current?.click();
                    }}>
                      <PaperclipIcon aria-hidden="true" className="size-4 shrink-0 text-ink-3" />
                      <span className="min-w-0 flex-1 text-left">
                        <span className="block font-medium text-ink">Attach CSV or text</span>
                        {attachments.length >= MAX_ATTACHMENTS ? <span className="mt-0 block text-meta text-ink-2">Attachment limit reached</span> : null}
                      </span>
                    </button>
                  ) : null}
                  {starters.slice(0, 3).map(starter => (
                    <button key={starter.text} type="button" className="composer-menu-row" onClick={() => {
                      onChange(starter.text);
                      insertFocusPending.current = true;
                      setActionsOpen(false);
                    }}>
                      <span className="min-w-0 flex-1 text-left">
                        <span className="block truncate font-medium text-ink">{starter.text}</span>
                        {starter.detail ? <span className="mt-0 block text-meta text-ink-2">{starter.detail}</span> : null}
                      </span>
                    </button>
                  ))}
                  <button type="button" className="composer-menu-row" disabled={!value} onClick={() => {
                    onChange("");
                    insertFocusPending.current = true;
                    setActionsOpen(false);
                  }}>
                    <span className="min-w-0 flex-1 text-left font-medium text-ink">Clear draft</span>
                  </button>
                </div>
              </PopoverContent>
            </Popover>
            {sourcePicker}
          </div>
          <div className="composer-right-actions">
            {desktopApp && setup && !replay ? (
              <Button variant="ghost" size="sm" className="composer-model" onClick={openDesktopSettings}>
                Connect model
              </Button>
            ) : (
            <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger asChild>
              <Button variant="ghost" size="sm" className="composer-model" aria-label={replay ? "About sample answers" : setup || chooseAgain ? modelLabel : `${modelLabel}, choose model`} disabled={!setup && !replay && models.length === 0} title={modelLabel}>
                <span className="composer-model-label">{setup ? <>Connect<span className="setup-object"> model</span></> : modelLabel}</span>
                <CaretDownIcon aria-hidden="true" className="size-3.5 shrink-0" />
              </Button>
            </PopoverTrigger>
            <PopoverContent side="top" align="end" sideOffset={8} collisionPadding={12} className="w-96 max-w-[calc(100vw-24px)] gap-1 rounded-card border-line bg-surface p-2 shadow-overlay">
              {replay ? (
                <p className="p-2 text-ui leading-relaxed text-ink-2">Each message plays the next sample answer. Your questions stay in this browser. Start a new chat to use a connected model.</p>
              ) : setup ? (
                <ModelSetup offline={unavailableModels.find(item => item.custom)} onCheck={() => { setOpen(false); onRetry(); }} />
              ) : (
                <p className="px-3 pt-1 text-meta font-medium text-ink-3">{navOptions.length ? "Choose a model" : "No model connected"}</p>
              )}
              {navOptions.length > 0 && (
              <div role="listbox" aria-label="Available models" onKeyDown={moveFocus} className="grid max-h-[min(60dvh,22rem)] gap-0 overflow-y-auto overscroll-contain">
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
                          <span className="mt-0 block text-meta text-ink-2">Uses the default connected provider</span>
                        </span>
                        <CheckIcon aria-hidden="true" className={cn("size-4 shrink-0 text-accent-ink", !autoSelected && "invisible")} />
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
                        <span className="flex flex-wrap items-center gap-x-2">
                          <span className="font-medium wrap-anywhere text-ink">{title}</span>
                          {item.default ? <span className="shrink-0 text-meta text-ink-2">Recommended</span> : null}
                        </span>
                        <span className="mt-0 block text-meta text-ink-2">{item.custom ? "custom endpoint" : `${provider}, ${capability!.descriptor}`}</span>
                      </span>
                      {capability ? <TierMeter tier={capability.tier} /> : null}
                      <CheckIcon aria-hidden="true" className={cn("size-4 shrink-0 text-accent-ink", !chosen && "invisible")} />
                    </button>
                  );
                })}
              </div>
              )}
              {desktopApp && !replay ? (
                <Button variant="ghost" size="sm" onClick={() => { setOpen(false); openDesktopSettings(); }}>
                  Model settings…
                </Button>
              ) : unavailableModels.length > 0 ? (
                <div className="mt-1 pt-1">
                  <button type="button" className="composer-model-option w-full" aria-expanded={showUnavailable} onClick={() => setShowUnavailable(value => !value)}>
                    <span className="min-w-0 flex-1 text-left text-meta text-ink-2">{showUnavailable ? "Hide" : "Show"} {unavailableProviderCount} unavailable {unavailableProviderCount === 1 ? "provider" : "providers"}</span>
                    <CaretDownIcon aria-hidden="true" className={cn("size-3.5 shrink-0 text-ink-3", showUnavailable && "rotate-180")} />
                  </button>
                  {showUnavailable ? (
                    <div className="grid gap-0">
                      {unavailableModels.map(item => {
                        const provider = item.engine ?? item.id.split(":")[0] ?? "model";
                        return (
                          <div key={item.id} className="composer-model-option" aria-disabled="true">
                            <span className="min-w-0 flex-1 text-left">
                              <span className="block font-medium wrap-anywhere text-ink">{item.label ?? item.id.replace(/^[^:]+:/, "")}</span>
                              <span className="mt-0 block text-meta text-ink-2">{item.custom ? "custom endpoint" : provider}{item.probeError ? `, ${item.probeError}` : ", unavailable"}</span>
                            </span>
                          </div>
                        );
                      })}
                      {operatorDetails ? (
                        <p className="px-2 pb-1 pt-1 text-meta text-ink-3">
                          Add a provider key or configure <code>DIME_CUSTOM_ENDPOINTS</code> in <code>backend/.env</code>, then restart the backend.
                        </p>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              ) : null}
            </PopoverContent>
            </Popover>
            )}
          {liveResponse && value.trim().length > 0 ? (
            <button
              type="button"
              className="composer-queue"
              disabled={stopping || queueFull}
              aria-label="Queue message"
              title={stopping ? "Waiting for Dime to stop" : queueFull ? "A message is already queued" : "Queue message — sends when the current answer finishes"}
              onClick={() => onSend(value)}
            >
              <ListPlusIcon aria-hidden="true" className="size-4" />
            </button>
          ) : null}
          <div className="composer-send-cluster" title={busy ? undefined : disabledReason}>
            <span className="relative flex">
              <button
                type={liveResponse ? "button" : "submit"}
                className="composer-send"
                disabled={stopping || (!liveResponse && !canSend)}
                aria-busy={stopping || undefined}
                aria-label={stopping ? "Stopping response" : liveResponse ? "Stop response" : "Send message"}
                title={stopping ? "Stopping response" : liveResponse ? "Stop response" : disabledReason}
                aria-describedby={!busy && !modelsLoading && modelError ? "model-error-setup" : !busy && !modelsLoading && !selected ? "provider-setup" : undefined}
                onClick={liveResponse ? onStop : undefined}
              >
                <AnimatePresence initial={false}>
                  <motion.span
                    key={liveResponse ? "stop" : "send"}
                    initial={reduceMotion ? { opacity: 1 } : { opacity: 0, y: 3, scale: 0.8, filter: "blur(2px)" }}
                    animate={{ opacity: 1, y: 0, scale: 1, filter: "blur(0px)" }}
                    exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: -3, scale: 0.8, filter: "blur(2px)" }}
                    transition={reduceMotion ? { duration: 0 } : SPRING_SWAP}
                    className="col-start-1 row-start-1 grid place-items-center"
                  >
                    {stopping ? <SpinnerGapIcon aria-hidden="true" className="size-4 motion-safe:animate-spin" /> : liveResponse ? <SquareIcon aria-hidden="true" weight="fill" className="size-3.5" /> : <ArrowUpIcon aria-hidden="true" size={20} />}
                  </motion.span>
                </AnimatePresence>
              </button>
              <AnimatePresence>
                {liveResponse ? (
                  <motion.svg
                    key="working"
                    aria-hidden="true"
                    viewBox="0 0 40 40"
                    initial={{ opacity: 0, scale: reduceMotion ? 1 : 0.9 }}
                    animate={reduceMotion ? { opacity: 1, scale: 1 } : { opacity: 1, scale: 1, rotate: 360 }}
                    exit={{ opacity: 0, transition: { duration: 0.15, ease: EASE_OUT } }}
                    transition={reduceMotion ? {
                      opacity: { duration: 0.2, ease: EASE_OUT },
                      scale: { duration: 0.2, ease: EASE_OUT },
                    } : {
                      opacity: { duration: 0.2, ease: EASE_OUT },
                      scale: { duration: 0.2, ease: EASE_OUT },
                      rotate: { duration: 1, ease: "linear", repeat: Number.POSITIVE_INFINITY },
                    }}
                    className="pointer-events-none absolute -inset-1 size-[calc(100%+8px)] text-accent"
                  >
                    <circle cx="20" cy="20" r="19" fill="none" stroke="currentColor" strokeOpacity={0.15} strokeWidth={1.5} />
                    <circle cx="20" cy="20" r="19" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeDasharray="30 90" />
                  </motion.svg>
                ) : null}
              </AnimatePresence>
            </span>
          </div>
          </div>
        </div>
      </form>
      {modelError ? (
        <div id="model-error-setup" className="prompt-setup" role="status">
          <p className="prompt-setup-copy">
            <strong>Live chat is unavailable.</strong> Dime couldn’t load the model list.
          </p>
          <div className="flex items-center gap-4">
            <button type="button" onClick={onRetry} className="prompt-setup-action">Retry</button>
            {sampleChat}
          </div>
        </div>
      ) : chooseAgain ? (
        <div id="provider-setup" className="prompt-setup flex flex-wrap items-center gap-x-3" role="status">
          <p className="prompt-setup-copy">This chat’s model is unavailable. Choose another to continue.</p>
          <button type="button" onClick={onRetry} className="prompt-setup-action">Reconnect</button>
        </div>
      ) : setup ? (
        <p id="provider-setup" className="sr-only">You can draft a question. Connect a model to send it.</p>
      ) : !selected && !modelsLoading ? (
        <div id="provider-setup" className="prompt-setup" role="status">
          <p className="prompt-setup-copy">
            Chat is off until a model provider is connected. To get started,{" "}
            <a href="https://github.com/mythiipanda/dime#connect-a-model" target="_blank" rel="noreferrer" className="prompt-setup-link">follow the setup guide <ArrowUpRightIcon size={16} aria-hidden="true" /></a>.
          </p>
          {sampleChat}
          {operatorDetails && (
            <QuietDetails label="Operator setup" subtle className="mt-1 [&>summary]:min-h-11 sm:[&>summary]:min-h-8">
              <p className="prompt-setup-copy">
                Add one supported key to <code>backend/.env</code> ({keys.join(", ")}). Restart the Node analyst backend with <code>--env-file=.env</code>, then refresh this page.
              </p>
            </QuietDetails>
          )}
        </div>
      ) : null}
    </div>
  );
}
