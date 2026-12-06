"use client";

import { ArrowUp, ChevronDown, Plus, Square } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import {
  type ComponentProps,
  type KeyboardEvent,
  type ReactNode,
  type TextareaHTMLAttributes,
  useId,
  useState,
} from "react";
import { ClipResizeFrame } from "@/components/motion/agents/clip-resize-frame";
import { Button } from "@/components/motion/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/motion/dropdown-menu";
import { MENU_ITEM_CLASS, MenuItemHighlight } from "@/components/motion/menu/menu-item-highlight";
import { Tooltip } from "@/components/motion/tooltip";
import { EASE_OUT, SPRING_LAYOUT, SPRING_SWAP } from "@/lib/ease";
import { useMessages } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import {
  handlePromptKeyDown,
  usePromptController,
  useTextareaAutosize,
} from "@/components/motion/agents/use-prompt-input";

const NO_COMMANDS: PromptCommand[] = [];

const LIST_IN = { duration: 0.18, ease: EASE_OUT } as const;
const LIST_OUT = { duration: 0.12, ease: EASE_OUT } as const;
const ROW_OUT = { duration: 0.1, ease: EASE_OUT } as const;
const ROW_MOVE = { layout: SPRING_LAYOUT, opacity: { duration: 0.16, ease: EASE_OUT } } as const;

export const promptInputMessages = {
  placeholder: "Ask the agent to do something…",
  label: "Prompt",
  addToPrompt: "Add to prompt",
  chooseModel: "Choose model",
  send: "Send prompt",
  stop: "Stop generating",
  commands: "Commands",
};

export type PromptInputMessages = typeof promptInputMessages;

export interface PromptModel {

  value: string;

  label: ReactNode;

  icon?: ReactNode;

  disabled?: boolean;
}

export interface PromptAction {

  value: string;

  label: ReactNode;

  description?: ReactNode;

  icon?: ReactNode;

  disabled?: boolean;
}

export interface PromptCommand {

  value: string;

  label: string;

  description?: ReactNode;

  icon?: ReactNode;
}

export interface PromptInputProps extends Omit<
  TextareaHTMLAttributes<HTMLTextAreaElement>,
  "value" | "defaultValue" | "onChange" | "onSubmit" | "children"
> {

  value?: string;

  defaultValue?: string;

  onValueChange?: (value: string) => void;

  models?: PromptModel[];

  model?: string;

  defaultModel?: string;

  onModelChange?: (model: string) => void;

  actions?: PromptAction[];

  onAction?: (action: string) => void;

  commands?: PromptCommand[];

  onCommand?: (command: string) => void;

  onSubmit?: (value: string, model?: string) => void | Promise<void>;

  loading?: boolean;

  onStop?: () => void;

  minRows?: number;

  maxRows?: number;

  leadingAction?: ReactNode;

  labels?: Partial<PromptInputMessages>;

  className?: string;
}


type Translate = (
  key: keyof PromptInputMessages & string,
  values?: Record<string, string | number>,
) => string;

function CommandRow({
  command,
  index,
  activeIndex,
  reduce,
  glide,
  baseId,
  optionId,
  moveTo,
  setGlide,
  pickCommand,
}: {
  command: PromptCommand;
  index: number;
  activeIndex: number;
  reduce: boolean;
  glide: boolean;
  baseId: string;
  optionId: (value: string) => string;
  moveTo: (id: string) => void;
  setGlide: (glide: boolean) => void;
  pickCommand: (command: PromptCommand) => void;
}) {
  const active = index === activeIndex;
  return (
    <motion.button
      layout={reduce ? false : "position"}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0, transition: ROW_OUT }}
      transition={ROW_MOVE}
      key={command.value}
      id={optionId(command.value)}
      type="button"
      role="option"
      aria-selected={active}
      tabIndex={-1}
      onPointerMove={() => {
        if (active) return;
        setGlide(true);
        moveTo(command.value);
      }}
      onPointerDown={(event) => event.preventDefault()}
      onClick={() => pickCommand(command)}
      className={cn(MENU_ITEM_CLASS, "cursor-default gap-2.5 text-foreground")}
    >
      {active ? (
        <MenuItemHighlight
          layoutId={`${baseId}-command-highlight`}
          reduce={reduce}
          instant={!glide}
        />
      ) : null}
      {command.icon ? (
        <span
          aria-hidden="true"
          className="flex shrink-0 text-muted-foreground [&_svg]:size-4"
        >
          {command.icon}
        </span>
      ) : null}
      <span className="shrink-0">{command.label}</span>
      {command.description ? (
        <span className="min-w-0 truncate text-xs text-muted-foreground">
          {command.description}
        </span>
      ) : null}
      <span className="ml-auto shrink-0 font-mono text-xs text-muted-foreground/70">
        /{command.value}
      </span>
    </motion.button>
  );
}

interface SlashCommandListProps {
  reduce: boolean;
  t: Translate;
  baseId: string;
  controller: ReturnType<typeof usePromptController>;
}

function SlashCommandList({
  reduce,
  t,
  baseId,
  controller,
}: SlashCommandListProps) {
  const {
    matches,
    activeIndex,
    glide,
    listId,
    optionId,
    moveTo,
    setGlide,
    pickCommand,
  } = controller;
  return (
    <motion.div
      key="commands"
      initial={reduce ? { opacity: 0 } : { opacity: 0, y: 6, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={
        reduce
          ? { opacity: 0, pointerEvents: "none", transition: LIST_OUT }
          : { opacity: 0, y: 4, pointerEvents: "none", transition: LIST_OUT }
      }
      transition={LIST_IN}
      style={{ transformOrigin: "bottom left" }}
      className="absolute inset-x-0 bottom-full z-20 mb-2"
    >
      <ClipResizeFrame edge="top" contentClassName="p-2">
        <div
          id={listId}
          role="listbox"
          aria-label={t("commands")}
          className="relative max-h-60 overflow-y-auto overscroll-contain"
        >
          <AnimatePresence initial={false} mode="popLayout">
            {matches.map((command, index) => (
              <CommandRow
                key={command.value}
                command={command}
                index={index}
                activeIndex={activeIndex}
                reduce={reduce}
                glide={glide}
                baseId={baseId}
                optionId={optionId}
                moveTo={moveTo}
                setGlide={setGlide}
                pickCommand={pickCommand}
              />
            ))}
          </AnimatePresence>
        </div>
      </ClipResizeFrame>
    </motion.div>
  );
}

function ActionsMenu({
  actions,
  onAction,
  actionsOpen,
  setActionsOpen,
  reduce,
  disabled,
  t,
}: {
  actions: PromptAction[];
  onAction?: (action: string) => void;
  actionsOpen: boolean;
  setActionsOpen: (open: boolean) => void;
  reduce: boolean;
  disabled?: boolean;
  t: Translate;
}) {
  return (
    <DropdownMenu open={actionsOpen} onOpenChange={setActionsOpen}>
      <Tooltip content={t("addToPrompt")} side="top">
        <AddButton
          open={actionsOpen}
          reduce={reduce}
          disabled={disabled}
          aria-label={t("addToPrompt")}
        />
      </Tooltip>
      <DropdownMenuContent side="top" align="start" sideOffset={8} className="w-72">
        {actions.map((action) => (
          <DropdownMenuItem
            key={action.value}
            disabled={action.disabled}
            onSelect={() => onAction?.(action.value)}
            textValue={typeof action.label === "string" ? action.label : undefined}
            className="items-start"
          >
            {action.icon ? (
              <span aria-hidden="true" className="mt-0.5 flex shrink-0">
                {action.icon}
              </span>
            ) : null}
            <span className="min-w-0 flex-1">
              <span className="block truncate">{action.label}</span>
              {action.description ? (
                <span className="block truncate text-xs leading-4 text-muted-foreground">
                  {action.description}
                </span>
              ) : null}
            </span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function ModelMenu({
  models,
  currentModel,
  currentModelValue,
  setModel,
  modelsOpen,
  setModelsOpen,
  reduce,
  disabled,
  t,
}: {
  models: PromptModel[];
  currentModel?: PromptModel;
  currentModelValue?: string;
  setModel: (model: string) => void;
  modelsOpen: boolean;
  setModelsOpen: (open: boolean) => void;
  reduce: boolean;
  disabled?: boolean;
  t: Translate;
}) {
  return (
    <DropdownMenu open={modelsOpen} onOpenChange={setModelsOpen}>
      <DropdownMenuTrigger disabled={disabled}>
        <button
          type="button"
          disabled={disabled}
          className="inline-flex h-8 min-w-0 max-w-52 items-center gap-1.5 rounded-full px-3 text-xs text-muted-foreground outline-none transition-colors hover:bg-foreground/[0.06] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none data-[state=open]:bg-foreground/[0.06] data-[state=open]:text-foreground"
        >
          {currentModel?.icon ? (
            <span aria-hidden="true" className="flex size-4 shrink-0 items-center justify-center [&_svg]:size-3.5">
              {currentModel.icon}
            </span>
          ) : null}
          <span className="truncate">{currentModel?.label ?? t("chooseModel")}</span>
          <motion.span
            aria-hidden="true"
            animate={{ rotate: modelsOpen ? 180 : 0 }}
            transition={reduce ? { duration: 0 } : SPRING_SWAP}
            className="flex shrink-0"
          >
            <ChevronDown className="size-3.5" />
          </motion.span>
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="start" sideOffset={8} className="w-56">
        <DropdownMenuRadioGroup value={currentModelValue ?? ""} onValueChange={setModel}>
          {models.map((option) => (
            <DropdownMenuRadioItem
              key={option.value}
              value={option.value}
              disabled={option.disabled}
              closeOnSelect
              textValue={typeof option.label === "string" ? option.label : undefined}
            >
              {option.icon ? (
                <span aria-hidden="true" className="flex shrink-0">
                  {option.icon}
                </span>
              ) : null}
              <span className="min-w-0 truncate">{option.label}</span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}



function buildKeyDownHandler(
  controller: ReturnType<typeof usePromptController>,
  onKeyDown?: (event: KeyboardEvent<HTMLTextAreaElement>) => void,
) {
  const {
    slashOpen,
    slashAt,
    activeCommand,
    pickCommand,
    moveActive,
    setGlide,
    setDismissedAt,
    submit,
  } = controller;
  return (event: KeyboardEvent<HTMLTextAreaElement>) =>
    handlePromptKeyDown(event, {
      slashOpen,
      slashAt,
      activeCommand,
      pickCommand,
      moveActive,
      setGlide,
      setDismissedAt,
      submit,
      onKeyDown,
    });
}

function PromptTextarea({
  controller,
  disabled,
  placeholder,
  ariaLabel,
  minRows,
  commandsEnabled,
  handleKeyDown,
  textareaProps,
  t,
}: {
  controller: ReturnType<typeof usePromptController>;
  disabled?: boolean;
  placeholder?: string;
  ariaLabel?: string;
  minRows: number;
  commandsEnabled: boolean;
  handleKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => void;
  textareaProps: Omit<
    TextareaHTMLAttributes<HTMLTextAreaElement>,
    "value" | "defaultValue" | "onChange" | "onSubmit" | "children"
  >;
  t: Translate;
}) {
  const {
    textareaRef,
    currentValue,
    slashOpen,
    activeCommand,
    listId,
    optionId,
    setValue,
    setCaret,
  } = controller;
  return (
    <textarea
      ref={textareaRef}
      value={currentValue}
      disabled={disabled}
      placeholder={placeholder ?? t("placeholder")}
      aria-label={ariaLabel ?? t("label")}
      rows={minRows}
      {...textareaProps}
      aria-autocomplete={commandsEnabled ? "list" : undefined}
      aria-controls={slashOpen ? listId : undefined}
      aria-activedescendant={activeCommand ? optionId(activeCommand.value) : undefined}
      onChange={(event) => {
        setValue(event.target.value);
        setCaret(event.target.selectionStart);
      }}
      onSelect={(event) => setCaret(event.currentTarget.selectionStart)}
      onKeyDown={handleKeyDown}
      className="scrollbar-hide block w-full resize-none overflow-y-auto bg-transparent px-2 pt-1.5 text-sm leading-6 text-foreground outline-none placeholder:text-muted-foreground/55"
    />
  );
}

function SubmitIcon({ loading, reduce }: { loading: boolean; reduce: boolean }) {
  return (
    <AnimatePresence initial={false} mode="popLayout">
      <motion.span
        key={loading ? "stop" : "send"}

        initial={reduce ? { opacity: 1 } : { opacity: 0, y: 3, scale: 0.8, filter: "blur(2px)" }}
        animate={{ opacity: 1, y: 0, scale: 1, filter: "blur(0px)" }}
        exit={reduce ? { opacity: 0 } : { opacity: 0, y: -3, scale: 0.8, filter: "blur(2px)" }}
        transition={reduce ? { duration: 0 } : SPRING_SWAP}
        className="grid place-items-center"
      >
        {loading ? (
          <Square className="size-3 fill-current" />
        ) : (
          <ArrowUp className="size-4" />
        )}
      </motion.span>
    </AnimatePresence>
  );
}

function WorkingSpinner({ reduce }: { reduce: boolean }) {
  return (
    <motion.svg
      key="working"
      aria-hidden="true"
      viewBox="0 0 40 40"
      initial={{ opacity: 0, scale: reduce ? 1 : 0.9 }}
      animate={{ opacity: 1, scale: 1, rotate: reduce ? 0 : 360 }}
      exit={{ opacity: 0, transition: { duration: 0.15, ease: EASE_OUT } }}
      transition={{
        opacity: { duration: 0.2, ease: EASE_OUT },
        scale: { duration: 0.2, ease: EASE_OUT },
        rotate: { duration: 1, ease: "linear", repeat: Number.POSITIVE_INFINITY },
      }}
      className="pointer-events-none absolute -inset-1 size-10 text-primary"
    >
      <circle cx="20" cy="20" r="19" fill="none" stroke="currentColor" strokeOpacity={0.15} strokeWidth="1.5" />
      <circle
        cx="20"
        cy="20"
        r="19"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeDasharray="30 90"
      />
    </motion.svg>
  );
}

function SubmitButton({
  loading,
  canSubmit,
  onStop,
  reduce,
  t,
}: {
  loading: boolean;
  canSubmit: boolean;
  onStop?: () => void;
  reduce: boolean;
  t: Translate;
}) {
  return (
    <span className="relative ml-auto flex">
      <Tooltip content={loading ? t("stop") : t("send")} side="top">
      <Button
        type={loading ? "button" : "submit"}
        size="icon"
        disabled={loading ? !onStop : !canSubmit}
        aria-label={loading ? t("stop") : t("send")}
        onClick={loading ? onStop : undefined}
        className={cn(
          "size-8 rounded-full",

          !loading && !canSubmit && "bg-foreground/[0.06] text-muted-foreground disabled:opacity-100",
        )}
      >
        <SubmitIcon loading={loading} reduce={reduce} />
      </Button>
      </Tooltip>
      <AnimatePresence>
        {loading ? (
          <WorkingSpinner reduce={reduce} />
        ) : null}
      </AnimatePresence>
    </span>
  );
}

export function PromptInput({
  value,
  defaultValue = "",
  onValueChange,
  models = [],
  model,
  defaultModel,
  onModelChange,
  actions = [],
  onAction,
  commands = NO_COMMANDS,
  onCommand,
  onSubmit,
  loading = false,
  onStop,
  minRows = 2,
  maxRows = 8,
  leadingAction,
  labels,
  className,
  disabled,
  placeholder,
  "aria-label": ariaLabel,
  onKeyDown,
  ...textareaProps
}: PromptInputProps) {
  const t = useMessages("promptInput", promptInputMessages, labels);
  const reduce = useReducedMotion() ?? false;
  const baseId = useId();
  const [actionsOpen, setActionsOpen] = useState(false);
  const [modelsOpen, setModelsOpen] = useState(false);
  const controller = usePromptController({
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
  });
  const { textareaRef, measurementRef, currentValue, slashOpen, submit } = controller;

  useTextareaAutosize(textareaRef, measurementRef, currentValue, minRows, maxRows);

  const handleKeyDown = buildKeyDownHandler(controller, onKeyDown);

  return (
    <form
      onSubmit={submit}
      className={cn(
        "relative w-full rounded-3xl border border-border/80 bg-background p-2 transition-colors focus-within:border-foreground/25",
        disabled && "opacity-60",
        className,
      )}
    >
      <div
        ref={measurementRef}
        aria-hidden="true"
        className="pointer-events-none invisible absolute inset-x-2 top-0 whitespace-pre-wrap px-2 text-sm leading-6 [overflow-wrap:break-word]"
      >
        {`${currentValue}​`}
      </div>
      <AnimatePresence>
        {slashOpen ? (
          <SlashCommandList
            reduce={reduce}
            t={t}
            baseId={baseId}
            controller={controller}
          />
        ) : null}
      </AnimatePresence>
      <PromptTextarea
        controller={controller}
        disabled={disabled}
        placeholder={placeholder}
        ariaLabel={ariaLabel}
        minRows={minRows}
        commandsEnabled={commands.length > 0}
        handleKeyDown={handleKeyDown}
        textareaProps={textareaProps}
        t={t}
      />

      <div className="mt-1 flex min-h-8 items-center gap-1">
        {actions.length ? (
          <ActionsMenu
            actions={actions}
            onAction={onAction}
            actionsOpen={actionsOpen}
            setActionsOpen={setActionsOpen}
            reduce={reduce}
            disabled={disabled || loading}
            t={t}
          />
        ) : null}
        {leadingAction}
        {models.length ? (
          <ModelMenu
            models={models}
            currentModel={controller.currentModel}
            currentModelValue={controller.currentModelValue}
            setModel={controller.setModel}
            modelsOpen={modelsOpen}
            setModelsOpen={setModelsOpen}
            reduce={reduce}
            disabled={disabled || loading}
            t={t}
          />
        ) : null}

        <SubmitButton
          loading={loading}
          canSubmit={controller.canSubmit}
          onStop={onStop}
          reduce={reduce}
          t={t}
        />
      </div>
    </form>
  );
}

function AddButton({
  open,
  reduce,
  ...props
}: ComponentProps<typeof Button> & { open: boolean; reduce: boolean }) {
  return (
    <DropdownMenuTrigger disabled={props.disabled}>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        {...props}
        className="size-8 rounded-full data-[state=open]:bg-foreground/[0.06] data-[state=open]:text-foreground"
      >
        <motion.span
          aria-hidden="true"
          animate={{ rotate: open ? 45 : 0 }}
          transition={reduce ? { duration: 0 } : SPRING_SWAP}
          className="flex"
        >
          <Plus className="size-4" />
        </motion.span>
      </Button>
    </DropdownMenuTrigger>
  );
}
