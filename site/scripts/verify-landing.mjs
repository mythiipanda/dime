import assert from "node:assert/strict";
import { readFile, stat } from "node:fs/promises";
import { resolve } from "node:path";
import { parse } from "parse5";

const output = resolve(process.argv[2] ?? "out");
const prefix = process.argv[3] ?? "/dime";
const document = parse(await readFile(resolve(output, "index.html"), "utf8"));
const ids = new Set();
const assets = new Set();
const links = new Set();
const tablists = new Set();
const teamMarks = new Set();
const previews = new Set();
const metadata = new Map();
let hasScript = false;
let copy = "";

function addAsset(url) {
  if (!url || /^(?:https?:)?\/\//.test(url)) return false;
  assets.add(url);
  return true;
}

function visit(node, inBody = false, control = false) {
  const { tagName, childNodes, attrs = [] } = node;
  if (node.nodeName === "#text" && inBody) copy += node.value;
  if (!tagName) return;

  const attr = Object.fromEntries(attrs.map(({ name, value }) => [name, value]));
  if (tagName === "script") {
    if (addAsset(attr.src) && ["", "module", "text/javascript", "application/javascript"].includes(attr.type ?? "")) hasScript = true;
    return;
  }
  if (tagName === "meta") metadata.set(attr.property ?? attr.name, attr.content);
  if (tagName === "link" && attr.rel === "canonical") metadata.set("canonical", attr.href);
  else if (tagName === "link" && attr.rel !== "preconnect") addAsset(attr.href);
  // Inactive tabs must retain their content and local assets in the static export.
  if (["style", "template", "noscript"].includes(tagName) || ("hidden" in attr && attr.role !== "tabpanel")) return;
  if (inBody) {
    if (attr.id) {
      assert.ok(!ids.has(attr.id), "Duplicate id: " + attr.id);
      ids.add(attr.id);
    }
    if (tagName === "a") {
      assert.ok(attr.href && !/\.(?:png|webp|svg|jpe?g)($|[?#])/i.test(attr.href), "Invalid landing link: " + attr.href);
      links.add(attr.href);
    }
    if (attr.role === "tablist") tablists.add(attr["aria-label"]);
    if (tagName === "img") {
      assert.ok(!control, "Product images must not be interactive");
      assert.ok(addAsset(attr.src) && "alt" in attr, "Image needs a local src and alt: " + attr.src);
      if (/\/_next\/static\/media\/[A-Z]{3}\..*\.webp$/.test(attr.src)) teamMarks.add(attr.alt);
      if (attr.src.endsWith(".png")) previews.add(attr.src);
    }
    if (attr.srcset) {
      for (const candidate of attr.srcset.split(",")) addAsset(candidate.trim().split(/\s+/)[0]);
    }
    for (const [, url] of (attr.style ?? "").matchAll(/url\(['"]?([^)'"]+)/g)) addAsset(url);
  }
  const interactive = control || tagName === "a" || tagName === "button";
  for (const child of childNodes) visit(child, inBody || tagName === "body", interactive);
}

visit(document.childNodes.find(node => node.tagName === "html"));

const canonical = "https://mythiipanda.github.io/dime/";
assert.equal(metadata.get("canonical"), canonical);
assert.equal(metadata.get("og:url"), canonical);
for (const key of ["og:image", "twitter:image"]) assert.equal(metadata.get(key), canonical + "og.png");
addAsset(prefix + "/og.png");
assert.ok(hasScript, "Missing local script");
assert.equal(teamMarks.size, 30, "Expected all 30 team marks");
assert.ok(previews.size >= 7, "Missing product views");
for (const view of previews) {
  assert.ok(assets.has(view.replace(".png", "-mobile.png")), "Missing mobile view for " + view);
}
for (const asset of assets) {
  assert.ok(asset.startsWith(prefix + "/"), "Public asset missing base path: " + asset);
  const path = decodeURIComponent(asset.split(/[?#]/)[0].slice(prefix.length + 1));
  assert.ok(!path.startsWith("/") && !path.split("/").includes(".."), "Invalid asset path: " + asset);
  assert.ok((await stat(resolve(output, path))).isFile(), "Missing asset file: " + asset);
}

for (const href of links) {
  if (href.startsWith("#")) assert.ok(ids.has(href.slice(1)), "Broken page link: " + href);
}
for (const id of ["main", "agent", "harness", "capabilities", "research", "docs", "quickstart"]) {
  assert.ok(ids.has(id), "Missing landing section: " + id);
}
for (const path of ["", "#quickstart", "#data-coverage", "/blob/main/ARCHITECTURE.md", "/blob/main/LICENSE"]) {
  assert.ok(links.has("https://github.com/mythiipanda/dime" + path), "Missing project link: " + path);
}
for (const name of ["Dime product views", "Workspaces"]) assert.ok(tablists.has(name), "Missing tablist: " + name);
for (const phrase of ["Jokić and Embiid", "How far is Boston from the luxury tax", "Boston match up with New York",
  "Jayson Tatum", "Jordan Walsh", "14 contracts", "$190.9M", "$200.4M", "$9.5M", "$1.7M",
  "on-demand skills", "read-only DuckDB", "tool history", "by invitation"]) {
  assert.ok(copy.includes(phrase), "Missing landing content: " + phrase);
}
assert.doesNotMatch(copy, /enlarge|git clone|npm install|run locally/i);
console.log("Static export verified:", assets.size, "assets,", links.size, "links,", previews.size, "responsive previews under", prefix || "/");
