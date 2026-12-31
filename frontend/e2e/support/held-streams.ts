import type { Page } from "playwright/test";

export async function installHeldStreams(page: Page, holdCount = Infinity) {
  const bodies: Record<string, unknown>[] = [];
  const active = new Map<string, Record<string, unknown>>();
  const stops: string[] = [];

  await page.addInitScript(() => {
    const fetch = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const response = await fetch(input, init);
      if (!response.headers.get("x-dime-run-id")?.startsWith("held-")) return response;
      const signal = init?.signal ?? (input instanceof Request ? input.signal : null);
      const body = new ReadableStream({
        start(controller) {
          if (signal?.aborted) controller.error(signal.reason);
          else signal?.addEventListener("abort", () => controller.error(signal.reason), { once: true });
        },
      });
      return new Response(body, { headers: response.headers, status: response.status });
    };
  });

  await page.route("**/api/v2/chat/stream**", async route => {
    const body = route.request().postDataJSON();
    bodies.push(body);
    const held = bodies.length <= holdCount;
    const run = `${held ? "held" : "completed"}-${bodies.length}`;
    if (held) active.set(run, body);
    await route.fulfill({
      contentType: "text/event-stream",
      headers: {
        "access-control-expose-headers": "X-Dime-Run-Id",
        "x-dime-run-id": run,
      },
      body: held ? "" : 'event: final_answer\ndata: {"text":"replay answer"}\n\nevent: graph_end\ndata: {}\n\n',
    });
  });

  await page.route("**/api/v2/runs/*/cancel", async route => {
    const request = route.request();
    const run = new URL(request.url()).pathname.split("/").at(-2)!;
    stops.push(run);
    const original = active.get(run);
    const { client, thread } = request.postDataJSON();
    const ok = request.method() === "POST" && !!client && !!thread && original?.client === client && original?.thread === thread;
    if (ok) active.delete(run);
    await route.fulfill({ status: ok ? 200 : 404, json: { ok } });
  });

  return { count: () => bodies.length, bodies: () => bodies, stops };
}
