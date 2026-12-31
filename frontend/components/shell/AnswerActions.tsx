"use client";

import { useMemo } from "react";
import { CheckIcon, CopyIcon, ExportIcon, PushPinIcon } from "@phosphor-icons/react";
import { toast } from "sonner";
import { MessageAction, MessageActions } from "@/components/ds/MessageActions";
import { useCopy } from "@/components/motion/vendor-lib/hooks/use-copy";
import { useSaveEvidence } from "@/components/notebooks/SaveEvidence";
import { ExportButton } from "@/components/sources/ExportButton";
import type { ChatMsg } from "@/components/site/harness/types";
import { answerEvidence } from "@/lib/notebook-evidence";
import { portableNote } from "@/lib/notebook-snapshot";
import { normalizeAnswerText } from "@/lib/stream/sanitize";

export function AnswerActions({ message }: { message: Extract<ChatMsg, { role: "assistant" }> }) {
  const save = useSaveEvidence();
  const evidence = useMemo(() => message.text && !message.stopped && !message.failure && !message.inFlight
    ? answerEvidence(message.text, message.carry, message.artifacts.length === 1 ? message.artifacts[0].title : undefined)
    : null, [message]);
  const { copied, copy } = useCopy({ onCopy: async () => {
    try { await navigator.clipboard.writeText(normalizeAnswerText(message.text)); }
    catch (cause) {
      toast.error("Couldn’t copy the answer. Select the text to copy it manually.");
      throw cause;
    }
  } });

  if (!message.text) return null;
  return <MessageActions>
    {save && evidence && <MessageAction label="Save answer to notebook" onClick={() => save(evidence)}>
      <PushPinIcon size={16} aria-hidden="true" />
    </MessageAction>}
    {evidence && <ExportButton title={evidence.title} text={portableNote(evidence.body) + "\n\n*" + evidence.origin + "*"}
      trigger={<MessageAction label="Export answer"><ExportIcon size={16} aria-hidden="true" /></MessageAction>} />}
    <MessageAction label={copied ? "Copied" : "Copy answer"} onClick={copy}>
      {copied ? <CheckIcon size={16} aria-hidden="true" /> : <CopyIcon size={16} aria-hidden="true" />}
    </MessageAction>
  </MessageActions>;
}
