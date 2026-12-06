import type { useMessages } from "@/lib/i18n";

export const comboboxMessages = {
  valuePlaceholder: "Select an option",
  inputLabel: "Search options",
  inputPlaceholder: "Search…",
  listLabel: "Options",
  empty: "No options found.",
};

export type ComboboxMessages = typeof comboboxMessages;

export type ComboboxTranslate = ReturnType<typeof useMessages<ComboboxMessages>>;
