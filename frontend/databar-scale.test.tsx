import "./test-dom";
import assert from "node:assert/strict";
import test from "node:test";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { JSDOM } from "jsdom";
import { DataBar, DataBarLegend, DataBarScale } from "./components/ds/DataBar";
import { CompositionBar } from "./components/ds/CompositionBar";

async function render(ui: React.ReactElement) {
  const dom = new JSDOM("<div id='root'></div>", { url: "http://localhost" });
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, Element: dom.window.Element, Node: dom.window.Node, IS_REACT_ACT_ENVIRONMENT: true });
  const host = dom.window.document.getElementById("root")!;
  const root = createRoot(host);
  await act(async () => root.render(ui));
  return { host, dom, root };
}


test("composition bars render one labeled stacked whole with quarter references", async () => {
  const { host, dom, root } = await render(<CompositionBar label="Illustrative shot composition" color="hsl(140 50% 40%)" segments={[
    { key: "rim", label: "Rim", value: 0.5 },
    { key: "mid", label: "Mid-range", value: 0.2 },
    { key: "three", label: "Three", value: 0.3 },
  ]} />);
  try {
    const meter = host.querySelector('[role="img"]')!;
    assert.match(meter.getAttribute("aria-label") ?? "", /Rim 50\.0%.*Mid-range 20\.0%.*Three 30\.0%/);
    assert.equal(meter.querySelectorAll("[class*='bg-material-line-strong']").length, 3, "quarter-position gridlines anchor segment lengths");
    const widths = [...meter.querySelectorAll("span[style*='width']")].map(node => (node as HTMLElement).style.width);
    assert.deepEqual(widths, ["50%", "20%", "30%"], "segments share one normalized composition width");
    assert.match(host.textContent ?? "", /0%.*25%.*50%.*75%.*100%/);
    assert.match(host.textContent ?? "", /Rim\s*50\.0%.*Mid-range\s*20\.0%.*Three\s*30\.0%/);
  } finally {
    await act(async () => root.unmount());
    dom.window.close();
  }
});

test("showScale preserves the row-flex track wrapper so the bar cannot collapse", async () => {
  const { host, dom, root } = await render(<DataBar value={20} domain={[0, 40]} showScale labelPosition="hidden" />);
  try {
    const track = host.querySelector("[class*='bg-inset']")!;
    assert.ok(track.className.includes("flex-1"), "track keeps flex-1 horizontal sizing");
    assert.ok(track.className.includes("h-1"), "dense track carries an explicit non-zero height class");
    const rowWrapper = track.parentElement!;
    assert.ok(rowWrapper.className.includes("flex"), "track sits inside a row-flex wrapper (#2177)");
    const column = rowWrapper.parentElement!;
    assert.ok(column.className.includes("flex-col"), "scale layout stacks track above endpoints");
    const scaleRow = rowWrapper.nextElementSibling!;
    assert.ok(scaleRow.className.includes("overflow-hidden"), "endpoint row clips rather than colliding with content rows");
    assert.ok(scaleRow.className.includes("whitespace-nowrap"), "endpoint labels never wrap into neighbouring rows");
    assert.ok(scaleRow.className.includes("justify-between"), "endpoints pin to the domain edges");
  } finally {
    await act(async () => root.unmount());
    dom.window.close();
  }
});

test("showScale renders a visible axis rule and hairline tick marks", async () => {
  const { host, dom, root } = await render(<DataBar value={20} domain={[0, 40]} showScale labelPosition="hidden" />);
  try {
    const scaleRow = host.querySelector("[class*='justify-between']")!;
    const rule = scaleRow.querySelector("[class*='bg-line']")!;
    assert.ok(rule, "scale carries a visible horizontal baseline rule");
    assert.ok(rule.className.includes("inset-x-0"), "rule spans the full bar geometry");
    const ticks = scaleRow.querySelectorAll("[class*='h-[3px]']");
    assert.ok(ticks.length >= 3, "at least three tick marks anchor the domain");
  } finally {
    await act(async () => root.unmount());
    dom.window.close();
  }
});

test("scale endpoints use compact tick formatting for large domains", async () => {
  const { host, dom, root } = await render(<DataBar value={30_000_000} domain={[0, 224_700_000]} showScale labelPosition="hidden" />);
  try {
    const text = host.textContent ?? "";
    assert.ok(text.includes("0"), "min endpoint renders");
    assert.ok(text.includes("224.7M"), "max endpoint compacts instead of a wide raw number");
    assert.ok(!text.includes("224,700,000"), "no unformatted wide tick");
  } finally {
    await act(async () => root.unmount());
    dom.window.close();
  }
});

test("small domains keep plain tick formatting", async () => {
  const { host, dom, root } = await render(<DataBar value={18.4} domain={[0, 40]} showScale labelPosition="hidden" />);
  try {
    const text = host.textContent ?? "";
    assert.ok(text.includes("40"), "plain max endpoint");
  } finally {
    await act(async () => root.unmount());
    dom.window.close();
  }
});

test("scaleUnit renders a unit legend on the max endpoint", async () => {
  const { host, dom, root } = await render(<DataBar value={20} domain={[0, 40]} showScale scaleUnit="PTS" labelPosition="hidden" />);
  try {
    const text = host.textContent ?? "";
    assert.ok(text.includes("40 PTS"), "unit legend rides the max endpoint");
  } finally {
    await act(async () => root.unmount());
    dom.window.close();
  }
});

test("custom format composes with the unit legend", async () => {
  const money = (value: number) => `$${(value / 1_000_000).toFixed(1)}M`;
  const { host, dom, root } = await render(<DataBar value={100_000_000} domain={[0, 224_700_000]} showScale format={money} labelPosition="hidden" />);
  try {
    const text = host.textContent ?? "";
    assert.ok(text.includes("$224.7M"), "custom tick format applies to endpoints");
  } finally {
    await act(async () => root.unmount());
    dom.window.close();
  }
});

test("signed zero tick drops out near the endpoints to avoid label collision", async () => {
  const { host, dom, root } = await render(<DataBar value={5} domain={[-1, 30]} signed showScale labelPosition="hidden" />);
  try {
    const absolute = host.querySelector("[data-zero-tick]");
    assert.equal(absolute, null, "zero tick suppressed when the baseline hugs an endpoint");
  } finally {
    await act(async () => root.unmount());
    dom.window.close();
  }
});

test("signed zero tick survives mid-domain", async () => {
  const { host, dom, root } = await render(<DataBar value={5} domain={[-30, 30]} signed showScale labelPosition="hidden" />);
  try {
    const absolute = host.querySelector("[data-zero-tick]");
    assert.ok(absolute, "zero tick survives mid-domain");
    assert.equal(absolute!.textContent, "0");
  } finally {
    await act(async () => root.unmount());
    dom.window.close();
  }
});

test("bars without showScale render no endpoint noise", async () => {
  const { host, dom, root } = await render(<DataBar value={20} domain={[0, 40]} labelPosition="hidden" />);
  try {
    assert.ok(!host.querySelector("[class*='justify-between']"), "no scale row without showScale");
  } finally {
    await act(async () => root.unmount());
    dom.window.close();
  }
});

test("invalid domain renders no scale and no bar fragment", async () => {
  const { host, dom, root } = await render(<DataBar value={20} domain={[40, 40]} showScale labelPosition="hidden" />);
  try {
    assert.ok(!host.querySelector("[class*='justify-between']"), "inverted domain cannot draw a scale");
  } finally {
    await act(async () => root.unmount());
    dom.window.close();
  }
});

test("DataBarLegend renders the shared domain endpoints with a bar glyph", async () => {
  const money = (value: number) => `$${(value / 1_000_000).toFixed(1)}M`;
  const { host, dom, root } = await render(<DataBarLegend domain={[0, 71_400_000]} format={money} />);
  try {
    const text = host.textContent ?? "";
    assert.ok(text.includes("$0.0M–$71.4M"), "legend spans the full shared domain");
    assert.ok(host.querySelector("[class*='bg-inset']"), "legend carries a recognition glyph");
  } finally {
    await act(async () => root.unmount());
    dom.window.close();
  }
});

test("DataBarLegend refuses invalid domains", async () => {
  const { host, dom, root } = await render(<DataBarLegend domain={[10, 5]} />);
  try {
    assert.equal(host.textContent, "", "inverted domain renders nothing");
  } finally {
    await act(async () => root.unmount());
    dom.window.close();
  }
});

test("scale ticks add aligned hairlines with selective labels", async () => {
  const money = (value: number) => `$${(value / 1_000_000).toFixed(1)}M`;
  const { host, dom, root } = await render(<DataBarScale domain={[0, 250_000_000]} format={money} showMidpoint={false} scaleTicks={[{ value: 50_000_000, label: false }, { value: 100_000_000, label: true }]} />);
  try {
    const scaleRow = host.querySelector("[class*='justify-between']")!;
    assert.equal(scaleRow.querySelectorAll("[class*='h-[3px]']").length, 4, "custom ticks join the endpoint hairlines");
    assert.ok((host.textContent ?? "").includes("$100.0M"), "a selected intermediate tick carries its formatted label");
    assert.ok(!(host.textContent ?? "").includes("$50.0M"), "unselected intermediate ticks stay label-free");
  } finally {
    await act(async () => root.unmount());
    dom.window.close();
  }
});

test("scale labels can retire while endpoint and midpoint hairlines remain", async () => {
  const { host, dom, root } = await render(<DataBarScale domain={[-3, 3]} signed showMidpoint={false} showScaleLabels={false} />);
  try {
    assert.equal(host.textContent, "", "a quiet shared scale carries no repeated numeric strip");
    assert.equal(host.querySelectorAll("[class*='h-[3px]']").length, 3, "terminal and zero hairlines still anchor the bar domain");
  } finally {
    await act(async () => root.unmount());
    dom.window.close();
  }
});

test("markers render a threshold tick in the track and a label on the scale", async () => {
  const money = (value: number) => `$${(value / 1_000_000).toFixed(1)}M`;
  const { host, dom, root } = await render(<DataBar value={190_000_000} domain={[0, 220_000_000]} showScale format={money} markers={[{ value: 165_000_000, label: "cap" }]} labelPosition="hidden" />);
  try {
    const meter = host.querySelector("[role='meter']");
    assert.equal(meter, null, "no meter role without an aria label");
    assert.ok(host.querySelector("[class*='bg-accent'][style*='left: 75%']"), "the threshold marker sits at its domain position");
    assert.ok((host.textContent ?? "").includes("cap"), "the threshold label rides the scale");
  } finally {
    await act(async () => root.unmount());
    dom.window.close();
  }
});

test("meter aria contract survives the scale layout", async () => {
  const { host, dom, root } = await render(<DataBar value={20} domain={[0, 40]} showScale labelPosition="hidden" ariaLabel="points per game" />);
  try {
    const meter = host.querySelector("[role='meter']")!;
    assert.equal(meter.getAttribute("aria-valuemin"), "0");
    assert.equal(meter.getAttribute("aria-valuemax"), "40");
    assert.equal(meter.getAttribute("aria-valuenow"), "20");
  } finally {
    await act(async () => root.unmount());
    dom.window.close();
  }
});
