"use client";

import { useState } from "react";
import { Share2 } from "lucide-react";
import { Popover, PopoverContent, PopoverDescription, PopoverTitle, PopoverTrigger } from "../ui/popover";
import { Button } from "../ds/Button";
import { MintedLink, copyToClipboard } from "../dime/MintedLink";
import { mintObject, shareLink } from "../../lib/objects-client";

type SharePhase =
  | { phase: "idle" }
  | { phase: "minting" }
  | { phase: "minted"; link: string; copied: boolean }
  | { phase: "error" };

export function ThreadShareControl({ thread, title }: { thread: string; title: string }) {
  const [share, setShare] = useState<SharePhase>({ phase: "idle" });
  const createLink = () => {
    if (share.phase === "minting") return;
    setShare({ phase: "minting" });
    mintObject("thread_grant", title.slice(0, 240) || "Shared analysis thread", { thread })
      .then(created => setShare({ phase: "minted", link: shareLink(created.read_token), copied: false }))
      .catch(() => setShare({ phase: "error" }));
  };
  const copyLink = (link: string) => {
    copyToClipboard(link, () => setShare(current => current.phase === "minted" ? { ...current, copied: true } : current));
  };
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button className="icon-button" aria-label="Share conversation" title="Share conversation">
          <Share2 size={15} aria-hidden="true" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80">
        <PopoverTitle>Share this conversation</PopoverTitle>
        <PopoverDescription className="text-[12px] leading-relaxed">
          Create a read-only link to the persisted analysis in this thread. The recipient sees the evidence transcript as it exists when the link is created.
        </PopoverDescription>
        {share.phase === "minted" ? (
          <MintedLink
            link={share.link}
            copied={share.copied}
            onCopy={copyLink}
            note="Anyone with this link can read a snapshot of the thread. Create a fresh link after adding turns you want included."
          />
        ) : (
          <div className="flex items-center gap-2">
            <Button size="sm" loading={share.phase === "minting"} onClick={createLink}>Create share link</Button>
            {share.phase === "error" && <span role="alert" className="text-[11.5px] text-red">Could not create the link. Try again.</span>}
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
