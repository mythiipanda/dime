export { formatMoneyCompact } from "./numeric-semantics";

export function exactMoney(value: number | null | undefined): string {
  if (value == null) return "-";
  const sign = value < 0 ? "−" : "";
  return `${sign}$${Math.abs(value).toLocaleString("en-US")}`;
}
