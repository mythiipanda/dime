type SearchJumpRole = "human" | "ai";

export type SearchJump = {
  thread: string;
  turn: number;
  role: SearchJumpRole;
  query: string;
  occurrence: number;
  offset: number;
};

export function encodeSearchJump(jump: SearchJump): string {
  return [
    "v1",
    jump.thread,
    String(jump.turn),
    jump.role,
    String(jump.occurrence),
    String(jump.offset),
    encodeURIComponent(jump.query.trim().slice(0, 120)),
  ].join(":");
}

export function decodeSearchJump(raw: string | null): SearchJump | null {
  if (!raw) return null;
  const parts = raw.split(":");
  if (parts.length < 7 || parts[0] !== "v1") return null;
  const turn = Number.parseInt(parts[2], 10);
  const occurrence = Number.parseInt(parts[4], 10);
  const offset = Number.parseInt(parts[5], 10);
  const role = parts[3] === "human" || parts[3] === "ai" ? parts[3] : null;
  let query = "";
  try {
    query = decodeURIComponent(parts.slice(6).join(":"));
  } catch {
    return null;
  }
  if (!parts[1] || !role || !query || !Number.isInteger(turn) || turn < 1 || !Number.isInteger(occurrence) || occurrence < 0 || !Number.isInteger(offset) || offset < 0) return null;
  return { thread: parts[1], turn, role, query, occurrence, offset };
}

export function readSearchJump(search: string, thread: string): SearchJump | null {
  const jump = decodeSearchJump(new URLSearchParams(search).get("jump"));
  return jump && jump.thread === thread ? jump : null;
}
