"use client";

import {
  type FormEvent,
  type KeyboardEvent,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useRowCursor } from "../vendor-lib/hooks/use-row-cursor";
import type { PromptCommand, PromptModel } from "@/components/motion/agents/prompt-input";

const NO_COMMANDS: PromptCommand[] = [];

export function useTextareaAutosize(
  textareaRef: RefObject<HTMLTextAreaElement | null>,
  measurementRef: RefObject<HTMLDivElement | null>,
  currentValue: string,
  minRows: number,
  maxRows: number,
) {
  const resizeTextarea = useCallback(() => {
    const textarea = textareaRef.current;
    const measurement = measurementRef.current;
    if (!textarea || !measurement || textarea.value !== currentValue) return;

    const lineHeight = 24;
    const nextHeight = Math.min(
      Math.max(measurement.scrollHeight, minRows * lineHeight),
      maxRows * lineHeight,
    );
    const height = `${nextHeight}px`;
    if (textarea.style.height !== height) textarea.style.height = height;
  }, [currentValue, maxRows, minRows, textareaRef, measurementRef]);

  useLayoutEffect(() => {
    resizeTextarea();
  }, [resizeTextarea]);

  useEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(resizeTextarea);
    observer.observe(textarea);
    return () => observer.disconnect();
  }, [resizeTextarea, textareaRef]);
}

export interface SlashKeyContext {
  slashOpen: boolean;
  slashAt: number;
  activeCommand?: PromptCommand;
  pickCommand: (command: PromptCommand) => void;
  moveActive: (delta: 1 | -1) => void;
  setGlide: (glide: boolean) => void;
  setDismissedAt: (index: number) => void;
  submit: (event?: FormEvent) => void;
  onKeyDown?: (event: KeyboardEvent<HTMLTextAreaElement>) => void;
}

export function handlePromptKeyDown(
  event: KeyboardEvent<HTMLTextAreaElement>,
  ctx: SlashKeyContext,
) {
  ctx.onKeyDown?.(event);
  if (ctx.slashOpen && !event.defaultPrevented && !event.nativeEvent.isComposing) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      ctx.setGlide(false);
      ctx.moveActive(event.key === "ArrowDown" ? 1 : -1);
      return;
    }
    if ((event.key === "Enter" && !event.shiftKey) || event.key === "Tab") {
      event.preventDefault();
      if (ctx.activeCommand) ctx.pickCommand(ctx.activeCommand);
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      ctx.setDismissedAt(ctx.slashAt);
      return;
    }
  }
  if (
    event.defaultPrevented ||
    event.key !== "Enter" ||
    event.shiftKey ||
    event.nativeEvent.isComposing
  ) {
    return;
  }
  event.preventDefault();
  ctx.submit();
}

export interface PromptControllerParams {
  value?: string;
  defaultValue: string;
  onValueChange?: (value: string) => void;
  models: PromptModel[];
  model?: string;
  defaultModel?: string;
  onModelChange?: (model: string) => void;
  commands: PromptCommand[];
  onCommand?: (command: string) => void;
  onSubmit?: (value: string, model?: string) => void | Promise<void>;
  loading: boolean;
  disabled?: boolean;
  baseId: string;
}

export function usePromptController({
  value,
  defaultValue,
  onValueChange,
  models,
  model,
  defaultModel,
  onModelChange,
  commands,
  onCommand,
  onSubmit,
  loading,
  disabled,
  baseId,
}: PromptControllerParams) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const measurementRef = useRef<HTMLDivElement>(null);
  const [internalValue, setInternalValue] = useState(defaultValue);
  const [internalModel, setInternalModel] = useState(
    defaultModel ?? models[0]?.value,
  );
  const currentValue = value ?? internalValue;
  const currentModelValue = model ?? internalModel;
  const currentModel = models.find(
    (option) => option.value === currentModelValue,
  );
  const canSubmit = Boolean(currentValue.trim()) && !disabled && !loading;

  const [caret, setCaret] = useState(currentValue.length);

  const [dismissedAt, setDismissedAt] = useState(-1);
  const slash = commands.length
    ? /(?:^|\s)\/([\w-]*)$/.exec(currentValue.slice(0, caret))
    : null;
  const query = slash ? slash[1].toLowerCase() : "";
  const slashAt = slash ? caret - slash[1].length - 1 : -1;
  const matches = slash
    ? commands.filter(
        (command) =>
          command.value.toLowerCase().includes(query) ||
          command.label.toLowerCase().includes(query),
      )
    : NO_COMMANDS;
  const slashOpen = matches.length > 0 && slashAt !== dismissedAt && !disabled;
  const commandRows = matches.map((command) => ({ id: command.value }));
  const { activeIndex, moveTo, moveActive } = useRowCursor(commandRows, query);
  const activeCommand = slashOpen ? matches[activeIndex] : undefined;
  const listId = `${baseId}-commands`;
  const optionId = (commandValue: string) => `${baseId}-command-${commandValue}`;

  const [glide, setGlide] = useState(false);

  const setValue = (next: string) => {
    if (value === undefined) setInternalValue(next);
    onValueChange?.(next);
  };

  const setModel = (next: string) => {
    if (model === undefined) setInternalModel(next);
    onModelChange?.(next);
  };

  const pickCommand = (command: PromptCommand) => {
    const inserted = `/${command.value} `;
    const next =
      currentValue.slice(0, slashAt) + inserted + currentValue.slice(caret);
    const nextCaret = slashAt + inserted.length;
    setValue(next);
    setCaret(nextCaret);
    onCommand?.(command.value);
    requestAnimationFrame(() => {
      textareaRef.current?.focus({ preventScroll: true });
      textareaRef.current?.setSelectionRange(nextCaret, nextCaret);
    });
  };

  const submit = (event?: FormEvent) => {
    event?.preventDefault();
    const prompt = currentValue.trim();
    if (!prompt || disabled || loading) return;

    onSubmit?.(prompt, currentModelValue);
    if (value === undefined) setInternalValue("");
    textareaRef.current?.focus({ preventScroll: true });
  };

  return {
    textareaRef,
    measurementRef,
    currentValue,
    currentModelValue,
    currentModel,
    canSubmit,
    setCaret,
    slashOpen,
    matches,
    activeIndex,
    activeCommand,
    moveTo,
    moveActive,
    listId,
    optionId,
    glide,
    setGlide,
    slashAt,
    setDismissedAt,
    setValue,
    setModel,
    pickCommand,
    submit,
  };
}

export type PromptController = ReturnType<typeof usePromptController>;
