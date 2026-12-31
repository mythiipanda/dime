import { readFile, mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";

const [web, output] = process.argv.slice(2);
const sharp = createRequire(join(web, "package.json"))("sharp");
const wordmark = await readFile(join(web, "public/dime.svg"), "utf8");
const initial = wordmark.match(/<path d="(M[^M"]+Z)/)?.[1];
if (!initial) throw new Error("The Dime wordmark has no initial.");

const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="2048" height="2048">
  <defs>
    <linearGradient id="enamel" x2=".1" y2="1">
      <stop stop-color="#2782ed"/><stop offset=".54" stop-color="#0964ce"/><stop offset="1" stop-color="#0849a5"/>
    </linearGradient>
    <linearGradient id="edge" x2="0" y2="1">
      <stop stop-color="white" stop-opacity=".45"/><stop offset=".6" stop-color="white" stop-opacity="0"/><stop offset="1" stop-color="#093d85" stop-opacity=".6"/>
    </linearGradient>
    <linearGradient id="letter" x2=".12" y2="1">
      <stop stop-color="white"/><stop offset="1" stop-color="#edf6ff"/>
    </linearGradient>
    <path id="tile" d="M512 100H389C296 100 245 108 196 139S121 213 109 276C101 314 100 360 100 406V618C100 664 101 710 109 748C121 811 147 854 196 885S296 924 389 924H635C728 924 779 916 828 885S903 811 915 748C923 710 924 664 924 618V406C924 360 923 314 915 276C903 213 877 170 828 139S728 100 635 100Z"/>
    <filter id="base"><feGaussianBlur stdDeviation="18"/></filter>
    <filter id="ink"><feGaussianBlur stdDeviation="5"/></filter>
  </defs>
  <use href="#tile" y="18" fill="#031935" opacity=".26" filter="url(#base)"/>
  <use href="#tile" fill="url(#enamel)" stroke="#083e8c" stroke-opacity=".4" stroke-width="3"/>
  <use href="#tile" fill="none" stroke="url(#edge)" stroke-width="4"/>
  <path d="${initial}" transform="translate(270 787) scale(.404)" fill="#052e70" opacity=".36" filter="url(#ink)"/>
  <path d="${initial}" transform="translate(270 783) scale(.404)" fill="url(#letter)"/>
</svg>`;

await mkdir(output, { recursive: true });
const image = await sharp(Buffer.from(svg)).png().toBuffer();
for (const size of [16, 32, 128, 256, 512]) {
  for (const scale of [1, 2]) {
    const name = `icon_${size}x${size}${scale === 2 ? "@2x" : ""}.png`;
    await sharp(image).resize(size * scale).toFile(join(output, name));
  }
}
