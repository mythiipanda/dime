"use client";

import { createContext, lazy, Suspense, useContext, useMemo, useRef, useState, type ComponentProps } from "react";
import type { LinkSafetyModalProps, Streamdown as StreamdownComponent } from "streamdown";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../ui/dialog";
import { Button } from "./Button";
import { cn } from "@/lib/utils";

const Streamdown = lazy(() => import("streamdown").then(module => ({ default: module.Streamdown })));

type StreamdownComponents = ComponentProps<typeof StreamdownComponent>["components"];
const DefaultLink = lazy(() => import("streamdown").then(({ defaultComponents }) => ({ default: defaultComponents.a })));
const InsideLink = createContext(false);

export function MarkdownLink(props: ComponentProps<typeof DefaultLink>) {
  return <InsideLink value><DefaultLink {...props} /></InsideLink>;
}

function ImageReference({ src, alt }: ComponentProps<typeof import("streamdown").defaultComponents.img>) {
  const nested = useContext(InsideLink);
  const name = alt?.trim() || "Image";
  if (nested || typeof src !== "string" || !/^https?:\/\//i.test(src)) return <span>{name}</span>;
  return <MarkdownLink href={src}>{name}</MarkdownLink>;
}

function ConfirmLink({ url, onClose, onConfirm }: LinkSafetyModalProps) {
  const [copy, setCopy] = useState<"idle" | "copied" | "error">("idle");
  const trigger = useRef<HTMLElement | null>(null);
  async function copyLink() {
    try {
      await navigator.clipboard.writeText(url);
      setCopy("copied");
    } catch { setCopy("error"); }
  }
  return <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
    <DialogContent className="max-w-md! p-4 sm:p-6" onOpenAutoFocus={() => {
      if (document.activeElement instanceof HTMLElement) trigger.current = document.activeElement;
    }} onCloseAutoFocus={event => {
      event.preventDefault();
      trigger.current?.focus({ preventScroll: true });
    }}>
      <DialogTitle className="text-body font-semibold">Open external link?</DialogTitle>
      <DialogDescription className="mt-3 select-text overflow-y-auto rounded-control bg-inset p-3 text-ui [overflow-wrap:anywhere] max-h-[40dvh]">{url}</DialogDescription>
      {copy === "error" && <p role="alert" className="mt-2 text-meta text-red">Select the link above to copy it manually.</p>}
      <div className="mt-4 flex flex-wrap justify-end gap-2 max-sm:[&>button]:px-2!">
        <Button size="sm" variant="quiet" onClick={onClose}>Cancel</Button>
        <Button size="sm" onClick={copyLink} aria-live="polite">{copy === "copied" ? "Copied" : "Copy link"}</Button>
        <Button size="sm" variant="primary" onClick={() => { onConfirm(); onClose(); }}>Open link</Button>
      </div>
    </DialogContent>
  </Dialog>;
}

const linkSafety = {
  enabled: true,
  renderModal: (props: LinkSafetyModalProps) => props.isOpen ? <ConfirmLink {...props} /> : null,
};
const references = { a: MarkdownLink, img: ImageReference };
const embedded = ["audio", "video", "source", "track", "iframe", "object", "embed"];

export function AnswerMarkdown({ children, fallback = children, animating = false, className, components }: { children: string; fallback?: string; animating?: boolean; className?: string; components?: StreamdownComponents }) {
  const classNames = cn("answer-markdown", className);
  const renderers = useMemo(() => components ? { ...references, ...components } : references, [components]);
  return (
    <Suspense fallback={<div data-markdown-fallback className={classNames}>{fallback}</div>}>
      <Streamdown
        mode={animating ? "streaming" : "static"}
        isAnimating={animating}
        controls={{ table: false, code: false, mermaid: false, image: false }}
        className={classNames}
        linkSafety={linkSafety}
        disallowedElements={embedded}
        components={renderers}
      >
        {children}
      </Streamdown>
    </Suspense>
  );
}
