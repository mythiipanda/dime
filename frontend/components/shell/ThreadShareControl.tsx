"use client";

import { useState } from "react";
import { ShareNetworkIcon } from "@phosphor-icons/react";
import { Popover, PopoverContent, PopoverDescription, PopoverTitle, PopoverTrigger } from "../ui/popover";
import { Button } from "../ds/Button";
import { MintedLink, copyToClipboard } from "../dime/MintedLink";
import { mintObject, shareLink } from "../../lib/objects-client";

export function ThreadShareControl({ thread, title, turns }: { thread: string; title: string; turns: number }) {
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
