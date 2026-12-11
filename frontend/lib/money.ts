export function moneyMillions(
  value: number | null | undefined,
  opts?: { fixedDecimals?: boolean },
): string {
  if (value == null) return "-";
  const sign = value < 0 ? "−" : "";
  const rounded = (Math.abs(value) / 1_000_000).toFixed(1);
  const body =
    !opts?.fixedDecimals && rounded.endsWith(".0")
      ? rounded.slice(0, -2)
      : rounded;
  return `${sign}$${body}M`;
}

export function exactMoney(value: number | null | undefined): string {
  if (value == null) return "-";
  const sign = value < 0 ? "−" : "";
  return `${sign}$${Math.abs(value).toLocaleString("en-US")}`;
}
