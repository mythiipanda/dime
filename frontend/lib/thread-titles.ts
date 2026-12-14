export function railDate(iso?: string): string | null {
  if (!iso) return null;
  const stamp = new Date(iso);
  if (Number.isNaN(stamp.getTime())) return null;
  const now = new Date();
  const sameDay = stamp.getFullYear() === now.getFullYear() && stamp.getMonth() === now.getMonth() && stamp.getDate() === now.getDate();
  if (sameDay) return stamp.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  return stamp.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

export function railTime(iso?: string): string | null {
  if (!iso) return null;
  const stamp = new Date(iso);
  if (Number.isNaN(stamp.getTime())) return null;
  return stamp.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
}
