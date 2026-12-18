import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { encodeSearchJump, decodeSearchJump, readSearchJump, type SearchJump } from "./lib/search-jump";

const jump: SearchJump = { thread: "thread-one", turn: 3, role: "ai", query: "second apron", occurrence: 1, offset: 248 };

test("search jump encoding round-trips and scopes to the minted thread", () => {
  const encoded = encodeSearchJump({ ...jump, query: "second apron: hard cap" });
  const decoded = decodeSearchJump(encoded);
  assert.deepEqual(decoded, { ...jump, query: "second apron: hard cap" });
  assert.equal(readSearchJump(`?jump=${encodeURIComponent(encoded)}`, "thread-one")?.turn, 3);
  assert.equal(readSearchJump(`?jump=${encodeURIComponent(encoded)}`, "other-thread"), null);
  assert.equal(readSearchJump("?jump=3", "thread-one"), null);
  assert.equal(decodeSearchJump("v1:thread-one:0:ai:0:0:second%20apron"), null);
});

test("jumpTargetFor selects the matching answer passage rather than the question bubble", async () => {
  const dom = new JSDOM(`<div class="conversation">
    <article class="user-turn-wrap" id="u1"><div class="user-turn">first question</div></article>
    <article class="assistant-turn"><div class="agent-response-content"><p>first answer</p></div></article>
    <article class="user-turn-wrap" id="u2"><div class="user-turn">second question</div></article>
    <article class="assistant-turn"><div class="agent-response-content"><p>second apron in an early unrelated answer</p></div></article>
    <article class="user-turn-wrap" id="u3"><div class="user-turn">third question</div></article>
    <article class="assistant-turn" id="a3"><div class="agent-response-content"><p>A long opening passage.</p><p id="hit">Final passage mentions the second apron once more.</p></div></article>
  </div>`, { url: "http://localhost/" });
  const { jumpTargetFor } = await import("./components/shell/chat-continuity-hooks");
  const container = dom.window.document.querySelector(".conversation") as unknown as HTMLElement;
  const target = jumpTargetFor(container, { ...jump, occurrence: 0 });
  assert.equal((target?.element as unknown as Element).id, "hit");
  assert.equal(target?.range?.toString(), "second apron");
  assert.notEqual((target?.element as unknown as Element).classList.contains("user-turn"), true);
});

test("jumpTargetFor uses occurrence metadata within one long answer", async () => {
  const dom = new JSDOM(`<div class="conversation">
    <article class="user-turn-wrap"><div class="user-turn">question</div></article>
    <article class="assistant-turn"><div class="agent-response-content"><p>second apron opening.</p><p>middle.</p><p id="second-hit">closing second apron passage.</p></div></article>
  </div>`, { url: "http://localhost/" });
  const { jumpTargetFor } = await import("./components/shell/chat-continuity-hooks");
  const container = dom.window.document.querySelector(".conversation") as unknown as HTMLElement;
  const target = jumpTargetFor(container, { thread: "t", turn: 1, role: "ai", query: "second apron", occurrence: 1, offset: 80 });
  assert.equal((target?.element as unknown as Element).id, "second-hit");
  assert.equal(target?.range?.toString(), "second apron");
});

test("jumpTargetFor targets the user bubble only for question-side matches", async () => {
  const dom = new JSDOM(`<div class="conversation">
    <article class="user-turn-wrap"><div class="user-turn" id="question-hit">What does the second apron change?</div></article>
    <article class="assistant-turn"><div class="agent-response-content"><p>answer</p></div></article>
  </div>`, { url: "http://localhost/" });
  const { jumpTargetFor } = await import("./components/shell/chat-continuity-hooks");
  const container = dom.window.document.querySelector(".conversation") as unknown as HTMLElement;
  const target = jumpTargetFor(container, { thread: "t", turn: 1, role: "human", query: "second apron", occurrence: 0, offset: 15 });
  assert.equal((target?.element as unknown as Element).id, "question-hit");
  assert.equal(jumpTargetFor(container, { thread: "t", turn: 4, role: "human", query: "second apron", occurrence: 0, offset: 15 }), null);
});

test("jumpTargetFor waits for enhanced markdown instead of locking onto the fallback", async () => {
  const dom = new JSDOM(`<div class="conversation">
    <article class="user-turn-wrap"><div class="user-turn">question</div></article>
    <article class="assistant-turn"><div class="agent-response-content"><div data-markdown-fallback><p id="fallback-hit">closing second apron passage.</p></div></div></article>
  </div>`, { url: "http://localhost/" });
  const { jumpTargetFor } = await import("./components/shell/chat-continuity-hooks");
  const container = dom.window.document.querySelector(".conversation") as unknown as HTMLElement;
  const jumpFor = { thread: "t", turn: 1, role: "ai" as const, query: "second apron", occurrence: 0, offset: 80 };
  assert.equal(jumpTargetFor(container, jumpFor), null);
  const fallback = dom.window.document.querySelector("[data-markdown-fallback]")!;
  fallback.removeAttribute("data-markdown-fallback");
  assert.equal((jumpTargetFor(container, jumpFor)?.element as unknown as Element).id, "fallback-hit");
});
