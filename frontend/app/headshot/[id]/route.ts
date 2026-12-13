const SOURCES = [
  (id: string) => `https://cdn.nba.com/headshots/nba/latest/260x190/${id}.png`,
  (id: string) => `https://ak-static.cms.nba.com/wp-content/uploads/headshots/nba/latest/260x190/${id}.png`,
];

const HIT_CACHE_CONTROL = "public, max-age=86400, stale-while-revalidate=604800";
const MISS_CACHE_CONTROL = "public, max-age=300";

async function fetchHeadshot(id: string): Promise<Response | null> {
  for (const source of SOURCES) {
    try {
      const upstream = await fetch(source(id), {
        signal: AbortSignal.timeout(8000),
        headers: { "User-Agent": "Mozilla/5.0 (compatible; DimeHeadshotProxy/1.0)" },
      });
      if (!upstream.ok) {
        upstream.body?.cancel().catch(() => {});
        continue;
      }
      const contentType = upstream.headers.get("content-type") ?? "";
      if (!contentType.startsWith("image/")) {
        upstream.body?.cancel().catch(() => {});
        continue;
      }
      return upstream;
    } catch {
      continue;
    }
  }
  return null;
}

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id: raw } = await params;
  const id = raw.replace(/\.png$/, "");
  if (!/^\d{1,10}$/.test(id)) {
    return new Response(null, { status: 400, headers: { "cache-control": MISS_CACHE_CONTROL } });
  }
  const upstream = await fetchHeadshot(id);
  if (!upstream || !upstream.body) {
    return new Response(null, { status: 404, headers: { "cache-control": MISS_CACHE_CONTROL } });
  }
  return new Response(upstream.body, {
    status: 200,
    headers: {
      "content-type": upstream.headers.get("content-type") ?? "image/png",
      "cache-control": HIT_CACHE_CONTROL,
    },
  });
}
