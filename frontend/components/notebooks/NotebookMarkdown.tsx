"use client";

import type { ComponentProps } from "react";
import { AnswerMarkdown, MarkdownLink } from "@/components/ds/AnswerMarkdown";
import { isFilmNoteLink } from "@/lib/notebook-snapshot";

function NotebookLink(props: ComponentProps<typeof MarkdownLink>) {
  const { href, children } = props;
  if (href && isFilmNoteLink(children, href))
    return <a className="notebook-film-note" href={href}>{children}</a>;
  return <MarkdownLink {...props} />;
}

const components = { a: NotebookLink };

export function NotebookMarkdown({ children }: { children: string }) {
  return <AnswerMarkdown components={components}>{children}</AnswerMarkdown>;
}
