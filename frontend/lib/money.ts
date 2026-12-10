export function moneyMillions(value: number | null | undefined): string {
  if (value == null) return "-";
  const sign = value < 0 ? "−" : "";
  return `${sign}$${Math.abs(value / 1_000_000).toFixed(1)}M`;
}

export function exactMoney(value: number | null | undefined): string {
  if (value == null) return "-";
  const sign = value < 0 ? "−" : "";
  return `${sign}$${Math.abs(value).toLocaleString("en-US")}`;
}
