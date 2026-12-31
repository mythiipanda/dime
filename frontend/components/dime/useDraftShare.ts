"use client";

import { useEffect, useRef, useState } from "react";
import { fetchOwnedObject, pinShare, readTokenFor, rotateObjectShare, shareLink } from "@/lib/objects-client";
import { copyToClipboard } from "./MintedLink";

type ShareState =
  | { phase: "idle" }
  | { phase: "minting" }
  | { phase: "minted"; link: string; copied: boolean; rotating?: boolean }
  | { phase: "error" };

export function useDraftShare(objectId: string | null, flush: () => Promise<boolean>) {
  const [share, setShare] = useState<ShareState>({ phase: "idle" });
  const shareAttempt = useRef(0);

  useEffect(() => () => { shareAttempt.current++; }, [objectId]);

  function clearShare() {
    shareAttempt.current++;
    setShare({ phase: "idle" });
  }

  async function mintShare() {
    if (!objectId || share.phase === "minting") return;
    const attempt = ++shareAttempt.current;
    setShare({ phase: "minting" });
    const synced = await flush();
    if (attempt !== shareAttempt.current) return;
    const pinned = synced && await pinShare(objectId);
    if (attempt !== shareAttempt.current) return;
    if (!pinned) {
      setShare({ phase: "error" });
      return;
    }
    let token = readTokenFor(objectId);
    if (!token) {
      const owned = await fetchOwnedObject(objectId);
      if (attempt !== shareAttempt.current) return;
      token = owned?.read_token ?? null;
    }
    if (!token) {
      setShare({ phase: "error" });
      return;
    }
    setShare({ phase: "minted", link: shareLink(token), copied: false });
  }

  async function rotateShare() {
    if (!objectId || share.phase !== "minted" || share.rotating) return;
    const attempt = ++shareAttempt.current;
    setShare({ ...share, rotating: true });
    const pinned = await pinShare(objectId);
    if (attempt !== shareAttempt.current) return;
    const token = pinned ? await rotateObjectShare(objectId) : null;
    if (attempt !== shareAttempt.current) return;
    if (!token) {
      setShare({ phase: "error" });
      return;
    }
    const link = shareLink(token);
    setShare({ phase: "minted", link, copied: false });
    copyLink(link);
  }

  function copyLink(link: string) {
    const attempt = shareAttempt.current;
    copyToClipboard(link, () => {
      if (attempt !== shareAttempt.current) return;
      setShare(current => current.phase === "minted" && current.link === link
        ? { ...current, copied: true }
        : current);
    });
  }

  function copyShare() {
    if (share.phase === "minted") copyLink(share.link);
  }

  return { share, clearShare, mintShare, copyShare, rotateShare };
}
