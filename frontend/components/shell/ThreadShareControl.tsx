"use client";

import { useState } from "react";
import { DownloadIcon, ShareNetworkIcon } from "@phosphor-icons/react";
import { Popover, PopoverContent, PopoverDescription, PopoverTitle, PopoverTrigger } from "../ui/popover";
import { Button } from "../ds/Button";
import { MintedLink, copyToClipboard } from "../dime/MintedLink";
import { mintObject, shareLink } from "../../lib/objects-client";
import { desktopApp } from "../../lib/desktop";
import { loadChatRuns } from "../../lib/chat-persistence";
import { exportDocumentFile } from "../../lib/export-file";
import { normalizeAnswerText } from "../../lib/stream/sanitize";
import { splitViewContext } from "../../lib/view-context";

type ThreadProps = { thread: string; title: string; turns: number };

export function ThreadShareControl(props: ThreadProps) {
  return desktopApp ? <ThreadExportControl {...props} /> : <ThreadLinkControl {...props} />;
}

function ThreadExportControl({ thread, title }: ThreadProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function download() {
    setBusy(true);
    setError("");
    try {
      const runs = await loadChatRuns(thread);
      const blocks = runs.flatMap(({ question, snapshot, inFlight, superseded }) => {
        if (inFlight || superseded || !snapshot.done || snapshot.failed || snapshot.halted) return [];
        const submission = snapshot.carry?.submission;
        const text = normalizeAnswerText(submission?.blocks.map(block => block.text).join("\n\n") || snapshot.text);
        if (!text.trim()) return [];
        const labels = new Set(snapshot.carry?.sources?.map(source => source.label).filter(Boolean));
        const meta = labels.size ? ["Sources: " + [...labels].join(", ")] : [];
        const lines = [text, ...(submission?.omitted ?? []).map(item => "Not covered: " + item)];
        return [{ heading: splitViewContext(question).text, meta, lines }];
      });
      if (!blocks.length) {
        setError("No completed answers are available to export yet.");
        return;
      }
      const name = splitViewContext(title).text.trim() || "Conversation";
      const subtitle = blocks.length === 1 ? "1 saved answer" : `${blocks.length} saved answers`;
      exportDocumentFile({ title: name, subtitle, generated: new Date().toISOString(), blocks }, name.slice(0, 80));
    } catch {
      setError("Could not export the conversation. Try again.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button type="button" className="icon-button" aria-label="Export conversation" title="Export conversation">
          <DownloadIcon size={16} aria-hidden="true" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80" aria-label="Export conversation">
        <PopoverTitle>Export conversation</PopoverTitle>
        <PopoverDescription>
          Save recent questions, completed answers and source names in a file that opens in any browser. Tool activity and raw source rows stay in Dime.
        </PopoverDescription>
        <Button size="sm" loading={busy} onClick={download}>Download HTML</Button>
        {error && <span role="alert" className="text-sm text-red">{error}</span>}
      </PopoverContent>
    </Popover>
  );
}

function ThreadLinkControl({ thread, title, turns }: ThreadProps) {
  const [minted, setMinted] = useState<{ link: string; copied: boolean; turns: number } | null>(null);
  const [minting, setMinting] = useState(false);
  const [error, setError] = useState(false);
  const createLink = () => {
    if (minting) return;
    setMinting(true);
    setError(false);
    const snapshotTurns = turns;
    mintObject("thread_grant", title.slice(0, 240) || "Shared analysis thread", { thread })
      .then(created => setMinted({ link: shareLink(created.read_token), copied: false, turns: snapshotTurns }))
      .catch(() => setError(true))
      .finally(() => setMinting(false));
  };
  const copyLink = (link: string) => {
    copyToClipboard(link, () => setMinted(current => current?.link === link ? { ...current, copied: true } : current));
  };
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button className="icon-button" aria-label="Share conversation" title="Share conversation">
          <ShareNetworkIcon size={16} aria-hidden="true" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80">
        <PopoverTitle>Share this conversation</PopoverTitle>
        <PopoverDescription>
          Create a read-only link to the persisted analysis in this thread. The recipient sees the evidence transcript as it exists when the link is created.
        </PopoverDescription>
        {minted ? (
          <>
            <MintedLink
              link={minted.link}
              copied={minted.copied}
              onCopy={copyLink}
              note="Anyone with this link can read a snapshot of the thread. Create a fresh link to include later turns."
            />
            {turns > minted.turns && (
              <div className="flex items-center gap-2">
                <Button size="xs" variant="quiet" loading={minting} onClick={createLink}>Create fresh link</Button>
                {error && <span role="alert" className="text-sm text-red">Could not create the link. Try again.</span>}
              </div>
            )}
          </>
        ) : (
          <div className="flex items-center gap-2">
            <Button size="sm" loading={minting} onClick={createLink}>Create share link</Button>
            {error && <span role="alert" className="text-sm text-red">Could not create the link. Try again.</span>}
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
