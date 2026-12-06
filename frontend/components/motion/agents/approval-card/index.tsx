"use client";

import {
  ArrowLeft,
  ArrowRight,
  Check,
  CircleHelp,
  LoaderCircle,
  MessageSquareText,
  X,
} from "lucide-react";
import { AnimatePresence, motion, useReducedMotion, type Variants } from "motion/react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ClipResizeFrame } from "@/components/motion/agents/clip-resize-frame";
import { IconSwap } from "@/components/motion/agents/icon-swap";
import { ActionSwapRollText } from "@/components/motion/action-swap-roll";
import { Button } from "@/components/motion/button";
import { Checkbox } from "@/components/motion/checkbox";
import { Input } from "@/components/motion/input";
import { RadioGroup, RadioGroupItem } from "@/components/motion/radio";
import { Tooltip } from "@/components/motion/tooltip";
import { EASE_OUT, SPRING_SWAP } from "@/lib/ease";
import { useMessages } from "../../i18n";
import { cn } from "@/lib/utils";
import { type ApprovalCardMessages, approvalCardMessages } from "./messages";
import type {
  ApprovalCardAnswer,
  ApprovalCardAnswers,
  ApprovalCardProps,
  ApprovalCardQuestion,
  ApprovalCardStatus,
} from "./types";

export { type ApprovalCardMessages, approvalCardMessages } from "./messages";
export type {
  ApprovalCardAnswer,
  ApprovalCardAnswers,
  ApprovalCardOption,
  ApprovalCardProps,
  ApprovalCardQuestion,
  ApprovalCardStatus,
} from "./types";

const EMPTY_ANSWER: ApprovalCardAnswer = { selected: [], custom: "" };

const QUESTION_VARIANTS: Variants = {
  enter: (direction: number) => ({ opacity: 0, x: 10 * direction }),
  center: { opacity: 1, x: 0, transition: { duration: 0.2, ease: EASE_OUT } },
  exit: (direction: number) => ({
    opacity: 0,
    x: -8 * direction,
    transition: { duration: 0.12, ease: EASE_OUT },
  }),
};

const STATUS_MESSAGE = {
  pending: "inputRequired",
  submitting: "submitting",
  approved: "approved",
  rejected: "rejected",
  "changes-requested": "changesRequested",
  answered: "answered",
} as const satisfies Record<ApprovalCardStatus, keyof ApprovalCardMessages>;

function getStatusClass(status: ApprovalCardStatus) {
  if (status === "approved" || status === "answered") {
    return "text-green";
  }
  if (status === "rejected") return "text-red";
  if (status === "changes-requested") {
    return "text-orange";
  }
  return "text-muted-foreground";
}

function getStatusBadgeClass(status: ApprovalCardStatus) {
  if (status === "pending" || status === "changes-requested") {
    return "border-orange/30 bg-orange-tint text-orange";
  }
  if (status === "submitting") {
    return "border-accent/30 bg-accent-tint text-accent-ink";
  }
  if (status === "approved" || status === "answered") {
    return "border-green/30 bg-green-tint text-green";
  }
  return "border-red/30 bg-red-tint text-red";
}

function isAnswered(answer: ApprovalCardAnswer) {
  return answer.selected.length > 0 || Boolean(answer.custom?.trim());
}

function QuestionOptions({
  question,
  answer,
  disabled,
  placeholder,
  onChange,
  onSingleSelect,
}: {
  question: ApprovalCardQuestion;
  answer: ApprovalCardAnswer;
  disabled: boolean;
  placeholder: string;
  onChange: (answer: ApprovalCardAnswer) => void;
  onSingleSelect?: () => void;
}) {
  const custom = answer.custom ?? "";

  return (
    <div className="mt-3">
      {question.options?.length ? (
        question.multiple ? (
          <div className="grid gap-0.5">
            {question.options.map((option) => (
              <Checkbox
                key={option.value}
                checked={answer.selected.includes(option.value)}
                disabled={disabled || option.disabled}
                label={option.label}
                description={option.description}
                onCheckedChange={(checked) =>
                  onChange({
                    ...answer,
                    selected: checked
                      ? [...answer.selected, option.value]
                      : answer.selected.filter((value) => value !== option.value),
                  })
                }
                className="min-h-9 rounded-lg px-1.5 py-1"
              />
            ))}
          </div>
        ) : (
          <RadioGroup
            value={answer.selected[0] ?? ""}
            onValueChange={(value) => {
              onChange({ selected: [value], custom: "" });
              onSingleSelect?.();
            }}
            className="gap-0.5"
          >
            {question.options.map((option) => (
              <RadioGroupItem
                key={option.value}
                value={option.value}
                label={option.label}
                description={option.description}
                disabled={disabled || option.disabled}
                className="min-h-9 rounded-lg px-1.5 py-1"
              />
            ))}
          </RadioGroup>
        )
      ) : null}

      {question.allowCustom ? (
        <Input
          value={custom}
          disabled={disabled}
          placeholder={question.customPlaceholder ?? placeholder}
          onChange={(value) =>
            onChange({
              selected: question.multiple ? answer.selected : [],
              custom: value,
            })
          }
          className={cn("p-0.5", question.options?.length && "mt-1.5")}
          classNames={{
            field: "h-10 rounded-full border border-border bg-transparent",
            input: "px-4 text-sm",
          }}
        />
      ) : null}
    </div>
  );
}

function ProgressDots({
  current,
  ids,
  label,
}: {
  current: number;
  ids: string[];
  label: string;
}) {
  const reduce = useReducedMotion() ?? false;
  return (
    <span className="flex gap-1.5">
      <span className="sr-only">{label}</span>
      {ids.map((id, index) => (
        <motion.span
          key={id}
          aria-hidden="true"
          initial={{
            scale: reduce || index === current ? 1 : 0.75,
            opacity: index <= current ? 1 : 0.35,
          }}
          animate={{
            scale: reduce || index === current ? 1 : 0.75,
            opacity: index <= current ? 1 : 0.35,
          }}
          transition={SPRING_SWAP}
          className="size-1.5 rounded-full bg-foreground"
        />
      ))}
    </span>
  );
}


interface CardHeaderProps {
  titleKey: string;
  displayTitle: React.ReactNode;
  questionMode: boolean;
  interactive: boolean;
  multipleQuestions: boolean;
  currentStep: number;
  questionCount: number;
  status: ApprovalCardStatus;
  statusLabel: string;
  onDismiss?: () => void;
  t: (key: keyof ApprovalCardMessages & string, values?: Record<string, string | number>) => string;
}

function CardStatusIcon({
  status,
  busy,
  interactive,
  questionMode,
  reduce,
}: {
  status: ApprovalCardStatus;
  busy: boolean;
  interactive: boolean;
  questionMode: boolean;
  reduce: boolean;
}) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "grid size-5 shrink-0 place-items-center text-muted-foreground",
        getStatusClass(status),
      )}
    >
      <IconSwap id={busy ? "busy" : interactive ? "ask" : status}>
        {busy ? (
          <LoaderCircle className={cn("size-4", !reduce && "animate-spin")} />
        ) : interactive ? (
          questionMode ? (
            <CircleHelp className="size-4" />
          ) : (
            <MessageSquareText className="size-4" />
          )
        ) : status === "rejected" ? (
          <X className="size-4" />
        ) : (
          <Check className="size-4" />
        )}
      </IconSwap>
    </span>
  );
}

function CardHeader({
  titleKey,
  displayTitle,
  questionMode,
  interactive,
  multipleQuestions,
  currentStep,
  questionCount,
  status,
  statusLabel,
  onDismiss,
  t,
}: CardHeaderProps) {
  return (
    <div className="flex min-w-0 items-start gap-3">
      <h3 className="min-w-0 flex-1 text-base font-medium leading-5 text-foreground">
        <ActionSwapRollText value={titleKey}>
          {displayTitle}
        </ActionSwapRollText>
      </h3>
      {questionMode && interactive ? (
        multipleQuestions ? (
          <span className="shrink-0 text-xs tabular-nums text-muted-foreground/65">
            {t("stepCount", {
              current: currentStep + 1,
              total: questionCount,
            })}
          </span>
        ) : null
      ) : (
        <span
          className={cn(
            "shrink-0 rounded-full border px-2 py-0.5 text-meta font-medium transition-colors",
            getStatusBadgeClass(status),
          )}
        >
          <ActionSwapRollText value={status}>{statusLabel}</ActionSwapRollText>
        </span>
      )}
      {onDismiss ? (
        <Tooltip content={t("dismiss")} side="top">
          <button
            type="button"
            aria-label={t("dismiss")}
            onClick={onDismiss}
            className="grid size-5 shrink-0 place-items-center rounded-full text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
          >
            <X className="size-4" />
          </button>
        </Tooltip>
      ) : null}
    </div>
  );
}

interface QuestionNavProps {
  t: CardHeaderProps["t"];
  busy: boolean;
  currentStep: number;
  questions: ApprovalCardQuestion[];
  multipleQuestions: boolean;
  currentAnswer: ApprovalCardAnswer;
  submitLabel?: React.ReactNode;
  reduce: boolean;
  setStep: (next: number) => void;
  continueQuestion: () => void;
}

function QuestionNav({
  t,
  busy,
  currentStep,
  questions,
  multipleQuestions,
  currentAnswer,
  submitLabel,
  reduce,
  setStep,
  continueQuestion,
}: QuestionNavProps) {
  return (
    <div className="mt-4 flex items-center gap-3">
      {multipleQuestions ? (
        <>
          <Tooltip content={t("previousQuestion")} side="top">
            <Button
              variant="ghost"
              size="icon"
              aria-label={t("previousQuestion")}
              disabled={busy || currentStep === 0}
              onClick={() => setStep(currentStep - 1)}
              className="rounded-full"
            >
              <ArrowLeft className="size-4" />
            </Button>
          </Tooltip>
          <ProgressDots
            current={currentStep}
            ids={questions.map((item) => item.id)}
            label={t("questionProgress", {
              current: currentStep + 1,
              total: questions.length,
            })}
          />
        </>
      ) : null}
      <Tooltip

        content={currentStep === questions.length - 1 ? null : t("nextQuestion")}
        side="top"
      >
        <Button
          size={currentStep === questions.length - 1 ? "sm" : "icon"}
          aria-label={
            currentStep === questions.length - 1
              ? t("submit")
              : t("nextQuestion")
          }
          disabled={busy || !isAnswered(currentAnswer)}
          onClick={continueQuestion}
          className="ml-auto rounded-full"
        >
          {busy ? (
            <LoaderCircle className={cn("size-4", !reduce && "animate-spin")} />
          ) : currentStep === questions.length - 1 ? (
            <>
              {submitLabel ?? t("submit")}
              <ArrowRight className="size-3.5" />
            </>
          ) : (
            <ArrowRight className="size-4" />
          )}
        </Button>
      </Tooltip>
    </div>
  );
}

function ApprovalActions({
  t,
  busy,
  approveLabel,
  onApprove,
  onRequestChanges,
  onReject,
}: {
  t: CardHeaderProps["t"];
  busy: boolean;
  approveLabel?: React.ReactNode;
  onApprove?: () => void;
  onRequestChanges?: () => void;
  onReject?: () => void;
}) {
  return (
    <div className="mt-4 flex flex-wrap items-center gap-2">
      <Button
        size="sm"
        disabled={busy}
        onClick={onApprove}
        className="rounded-full"
      >
        {approveLabel ?? t("approve")}
      </Button>
      {onRequestChanges ? (
        <Button
          variant="secondary"
          size="sm"
          disabled={busy}
          onClick={onRequestChanges}
          className="rounded-full"
        >
          {t("requestChanges")}
        </Button>
      ) : null}
      {onReject ? (
        <Button
          variant="ghost"
          size="sm"
          disabled={busy}
          onClick={onReject}
          className="rounded-full text-muted-foreground hover:text-red"
        >
          {t("reject")}
        </Button>
      ) : null}
    </div>
  );
}

interface QuestionStepProps {
  question: ApprovalCardQuestion;
  direction: 1 | -1;
  reduce: boolean;
  currentAnswer: ApprovalCardAnswer;
  busy: boolean;
  updateCurrentAnswer: (next: ApprovalCardAnswer) => void;
  queueAutoAdvance: () => void;
  t: CardHeaderProps["t"];
}

function QuestionStep({
  question,
  direction,
  reduce,
  currentAnswer,
  busy,
  updateCurrentAnswer,
  queueAutoAdvance,
  t,
}: QuestionStepProps) {
  return (
    <AnimatePresence initial={false} mode="wait" custom={direction}>
      <motion.div
        key={question.id}
        custom={direction}
        variants={QUESTION_VARIANTS}
        initial={reduce ? false : "enter"}
        animate="center"
        exit={reduce ? { opacity: 0, transition: { duration: 0 } } : "exit"}
      >
        {question.description ? (
          <p className="mt-1 leading-5 text-muted-foreground">
            {question.description}
          </p>
        ) : null}
        <QuestionOptions
          question={question}
          answer={currentAnswer}
          disabled={busy}
          placeholder={t("customPlaceholder")}
          onChange={updateCurrentAnswer}
          onSingleSelect={queueAutoAdvance}
        />
      </motion.div>
    </AnimatePresence>
  );
}

interface InteractiveFormProps {
  questionMode: boolean;
  question?: ApprovalCardQuestion;
  direction: 1 | -1;
  reduce: boolean;
  currentAnswer: ApprovalCardAnswer;
  busy: boolean;
  description?: React.ReactNode;
  children?: React.ReactNode;
  questions: ApprovalCardQuestion[];
  currentStep: number;
  multipleQuestions: boolean;
  submitLabel?: React.ReactNode;
  approveLabel?: React.ReactNode;
  onApprove?: () => void;
  onRequestChanges?: () => void;
  onReject?: () => void;
  updateCurrentAnswer: (next: ApprovalCardAnswer) => void;
  queueAutoAdvance: () => void;
  setStep: (next: number) => void;
  continueQuestion: () => void;
  t: CardHeaderProps["t"];
}

function InteractiveForm({
  questionMode,
  question,
  direction,
  reduce,
  currentAnswer,
  busy,
  description,
  children,
  questions,
  currentStep,
  multipleQuestions,
  submitLabel,
  approveLabel,
  onApprove,
  onRequestChanges,
  onReject,
  updateCurrentAnswer,
  queueAutoAdvance,
  setStep,
  continueQuestion,
  t,
}: InteractiveFormProps) {
  return (
    <motion.div
      key="form"
      exit={{ opacity: 0, transition: { duration: 0.14, ease: EASE_OUT } }}
    >
      {questionMode && question ? (
        <QuestionStep
          question={question}
          direction={direction}
          reduce={reduce}
          currentAnswer={currentAnswer}
          busy={busy}
          updateCurrentAnswer={updateCurrentAnswer}
          queueAutoAdvance={queueAutoAdvance}
          t={t}
        />
      ) : (
        <div>
          {description ? (
            <p className="mt-1 leading-5 text-muted-foreground">
              {description}
            </p>
          ) : null}
          {children ? <div className="mt-3">{children}</div> : null}
        </div>
      )}

      {questionMode ? (
        <QuestionNav
          t={t}
          busy={busy}
          currentStep={currentStep}
          questions={questions}
          multipleQuestions={multipleQuestions}
          currentAnswer={currentAnswer}
          submitLabel={submitLabel}
          reduce={reduce}
          setStep={setStep}
          continueQuestion={continueQuestion}
        />
      ) : (
        <ApprovalActions
          t={t}
          busy={busy}
          approveLabel={approveLabel}
          onApprove={onApprove}
          onRequestChanges={onRequestChanges}
          onReject={onReject}
        />
      )}
    </motion.div>
  );
}

interface ApprovalControllerInput {
  questions: ApprovalCardQuestion[];
  status: ApprovalCardStatus;
  answers?: ApprovalCardAnswers;
  defaultAnswers: ApprovalCardAnswers;
  onAnswersChange?: (answers: ApprovalCardAnswers) => void;
  step?: number;
  defaultStep: number;
  onStepChange?: (step: number) => void;
  onSubmit?: (answers: ApprovalCardAnswers) => void;
  title?: React.ReactNode;
  labels?: Partial<ApprovalCardMessages>;
}

function useApprovalController({
  questions,
  status,
  answers,
  defaultAnswers,
  onAnswersChange,
  step,
  defaultStep,
  onStepChange,
  onSubmit,
  title,
  labels,
}: ApprovalControllerInput) {
  const t = useMessages("approvalCard", approvalCardMessages, labels);
  const reduce = useReducedMotion() ?? false;
  const [internalAnswers, setInternalAnswers] =
    useState<ApprovalCardAnswers>(defaultAnswers);
  const [internalStep, setInternalStep] = useState(defaultStep);
  const autoAdvanceTimer = useRef<number | undefined>(undefined);
  const currentAnswers = answers ?? internalAnswers;
  const currentStep = Math.min(
    Math.max(0, step ?? internalStep),
    Math.max(0, questions.length - 1),
  );
  const question = questions[currentStep];
  const questionMode = questions.length > 0;
  const multipleQuestions = questions.length > 1;
  const pending = status === "pending";
  const busy = status === "submitting";
  const interactive = pending || busy;
  const currentAnswer = question
    ? (currentAnswers[question.id] ?? EMPTY_ANSWER)
    : EMPTY_ANSWER;
  const displayTitle = question?.title ?? title ?? t("title");
  const titleKey = question?.id ?? String(status);
  const statusLabel = t(STATUS_MESSAGE[status]);

  const clearAutoAdvance = useCallback(() => {
    if (autoAdvanceTimer.current === undefined) return;
    window.clearTimeout(autoAdvanceTimer.current);
    autoAdvanceTimer.current = undefined;
  }, []);

  useEffect(() => clearAutoAdvance, [clearAutoAdvance]);

  const setAnswers = useCallback(
    (next: ApprovalCardAnswers) => {
      if (answers === undefined) setInternalAnswers(next);
      onAnswersChange?.(next);
    },
    [answers, onAnswersChange],
  );

  const [direction, setDirection] = useState<1 | -1>(1);

  const setStep = (next: number) => {
    clearAutoAdvance();
    setDirection(next < currentStep ? -1 : 1);
    if (step === undefined) setInternalStep(next);
    onStepChange?.(next);
  };

  const answersRef = useRef(currentAnswers);
  useLayoutEffect(() => {
    answersRef.current = currentAnswers;
  });
  const updateCurrentAnswer = (next: ApprovalCardAnswer) => {
    if (!question) return;
    const merged = { ...answersRef.current, [question.id]: next };
    answersRef.current = merged;
    setAnswers(merged);
  };

  const continueQuestion = () => {
    if (currentStep < questions.length - 1) {
      setStep(currentStep + 1);
      return;
    }
    onSubmit?.(currentAnswers);
  };

  const queueAutoAdvance = () => {
    if (
      !question ||
      question.multiple ||
      question.autoAdvance === false ||
      currentStep >= questions.length - 1 ||
      busy
    ) {
      return;
    }

    clearAutoAdvance();
    const queuedFor = question.id;
    autoAdvanceTimer.current = window.setTimeout(() => {
      autoAdvanceTimer.current = undefined;

      const now = latest.current;
      if (!now.pending || now.questionId !== queuedFor) return;
      if (now.currentStep >= now.questionCount - 1) return;
      now.setStep(now.currentStep + 1);
    }, 240);
  };
  const latest = useRef({
    pending,
    questionId: question?.id,
    currentStep,
    questionCount: questions.length,
    setStep,
  });
  useLayoutEffect(() => {
    latest.current = {
      pending,
      questionId: question?.id,
      currentStep,
      questionCount: questions.length,
      setStep,
    };
  });
  return {
    t,
    reduce,
    currentAnswers,
    currentStep,
    question,
    questionMode,
    multipleQuestions,
    pending,
    busy,
    interactive,
    currentAnswer,
    displayTitle,
    titleKey,
    statusLabel,
    direction,
    setStep,
    updateCurrentAnswer,
    continueQuestion,
    queueAutoAdvance,
  };
}

export function ApprovalCard({
  title,
  description,
  children,
  questions = [],
  status = "pending",
  answers,
  defaultAnswers = {},
  onAnswersChange,
  step,
  defaultStep = 0,
  onStepChange,
  onSubmit,
  onApprove,
  onReject,
  onRequestChanges,
  onDismiss,
  approveLabel,
  submitLabel,
  result,
  labels,
  className,
}: ApprovalCardProps) {
  const {
    t,
    reduce,
    currentStep,
    question,
    questionMode,
    multipleQuestions,
    busy,
    interactive,
    currentAnswer,
    displayTitle,
    titleKey,
    statusLabel,
    direction,
    setStep,
    updateCurrentAnswer,
    continueQuestion,
    queueAutoAdvance,
  } = useApprovalController({
    questions,
    status,
    answers,
    defaultAnswers,
    onAnswersChange,
    step,
    defaultStep,
    onStepChange,
    onSubmit,
    title,
    labels,
  });

  return (

    <ClipResizeFrame
      data-state={status}
      aria-busy={busy}
      className={cn("w-full text-sm", className)}
      contentClassName="p-4"
    >
      <div className="flex items-start gap-3">
        <CardStatusIcon
          status={status}
          busy={busy}
          interactive={interactive}
          questionMode={questionMode}
          reduce={reduce}
        />

        <div className="relative min-w-0 flex-1">
          <CardHeader
            titleKey={titleKey}
            displayTitle={displayTitle}
            questionMode={questionMode}
            interactive={interactive}
            multipleQuestions={multipleQuestions}
            currentStep={currentStep}
            questionCount={questions.length}
            status={status}
            statusLabel={statusLabel}
            onDismiss={onDismiss}
            t={t}
          />
          <AnimatePresence initial={false} mode="popLayout">
          {interactive ? (
            <InteractiveForm
              questionMode={questionMode}
              question={question}
              direction={direction}
              reduce={reduce}
              currentAnswer={currentAnswer}
              busy={busy}
              description={description}
              questions={questions}
              currentStep={currentStep}
              multipleQuestions={multipleQuestions}
              submitLabel={submitLabel}
              approveLabel={approveLabel}
              onApprove={onApprove}
              onRequestChanges={onRequestChanges}
              onReject={onReject}
              updateCurrentAnswer={updateCurrentAnswer}
              queueAutoAdvance={queueAutoAdvance}
              setStep={setStep}
              continueQuestion={continueQuestion}
              t={t}
            >
              {children}
            </InteractiveForm>
          ) : (
            <motion.p
              key="result"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1, transition: { duration: 0.2, delay: 0.06, ease: EASE_OUT } }}
              className="mt-1 text-sm text-muted-foreground"
            >
              {result ?? statusLabel}
            </motion.p>
          )}
          </AnimatePresence>
        </div>
      </div>
    </ClipResizeFrame>
  );
}
