import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";
import { resolve } from "node:path";

const output = resolve(process.argv[2] ?? "out");
const prefix = process.argv[3] ?? "/dime";
const html = await readFile(resolve(output, "index.html"), "utf8");
const urls = [...html.matchAll(/<(?:img|script|link|source)\b[^>]*>/g)]
  .map((match) => match[0])
  .filter((tag) => !tag.includes('rel="preconnect"'))
  .flatMap((tag) => [...tag.matchAll(/\b(?:src|href|srcset)="([^"]+)"/gi)]
    .flatMap((match) => match[1].split(",").map((candidate) => candidate.trim().split(/\s+/)[0])))
  .filter((url) => url.startsWith("/") && !url.startsWith("//"));
assert.ok(urls.length > 5, "Export must include its media and script references");
for (const url of urls) {
  assert.ok(url.startsWith(prefix + "/"), "Public asset missing base path: " + url);
  const relative = decodeURIComponent(url.slice(prefix.length + 1).split("?")[0]);
  await access(resolve(output, relative));
}
assert.match(html, /How far is Boston from the luxury tax/);
assert.match(html, /Dime product views/);
assert.match(html, /Jokić and Embiid/);
assert.match(html, /Boston match up with New York/);
for (const id of ["capabilities", "agent", "quickstart"]) {
  assert.ok(html.includes(`id="${id}"`), "Missing landing section: " + id);
}
for (const amount of ["$190.9M", "$200.4M", "$9.5M", "$1.7M"]) {
  assert.ok(html.includes(amount), "Missing Boston payroll figure: " + amount);
}
assert.match(html, /Jayson Tatum/);
assert.match(html, /Jordan Walsh/);
assert.match(html, /beta warehouse requires an invite token/);
console.log("Static export verified:", urls.length, "asset references under", prefix || "/");
