"use client";

export function artifactChartExportSurface(container: HTMLElement | null): SVGElement | null {
  return container?.querySelector<SVGElement>("svg.recharts-surface") ?? null;
}

export function downloadArtifactChartPng(container: HTMLElement | null, title: string) {
  const svg = artifactChartExportSurface(container);
  if (!svg || !container) return;
  const clone = svg.cloneNode(true) as SVGElement;
  const box = svg.getBoundingClientRect();
  const content = (svg as unknown as SVGGraphicsElement).getBBox();
  const contentRight = content.x + content.width;
  const contentBottom = content.y + content.height;
  const exportPadding = 16;
  const x0 = Math.min(0, content.x) - (content.x < 0 ? exportPadding : 0);
  const y0 = Math.min(0, content.y) - (content.y < 0 ? exportPadding : 0);
  const x1 = Math.max(box.width, contentRight) + (contentRight > box.width ? exportPadding : 0);
  const y1 = Math.max(box.height, contentBottom) + (contentBottom > box.height ? exportPadding : 0);
  const exportWidth = Math.max(1, x1 - x0);
  const exportHeight = Math.max(1, y1 - y0);
  clone.setAttribute("width", String(exportWidth));
  clone.setAttribute("height", String(exportHeight));
  clone.setAttribute("viewBox", `${x0} ${y0} ${exportWidth} ${exportHeight}`);
  const computed = getComputedStyle(container);
  for (const value of ["--ink", "--ink-2", "--ink-3", "--surface", "--line", "--line-soft", "--line-strong", "--field", "--green", "--orange", "--accent-ink", "--type-meta"]) {
    const resolved = computed.getPropertyValue(value).trim();
    if (resolved) clone.style.setProperty(value, resolved);
  }
  clone.style.fontFamily = computed.fontFamily;
  clone.style.fontFeatureSettings = computed.fontFeatureSettings;
  clone.style.letterSpacing = computed.letterSpacing;
  clone.style.wordSpacing = computed.wordSpacing;
  const surface = computed.getPropertyValue("--surface").trim();
  if (!surface) return;
  const xml = new XMLSerializer().serializeToString(clone);
  const img = new Image();
  img.onload = () => {
    const canvas = document.createElement("canvas");
    canvas.width = exportWidth * 2;
    canvas.height = exportHeight * 2;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = surface;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const link = document.createElement("a");
    link.href = canvas.toDataURL("image/png");
    link.download = `${(title || "chart").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}.png`;
    document.body.appendChild(link);
    link.click();
    link.remove();
  };
  img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(xml);
}
