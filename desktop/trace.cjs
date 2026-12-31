const { createRequire } = require("node:module");
const { join } = require("node:path");
const load = createRequire(join(process.cwd(), "package.json"));
const { nodeFileTrace } = load("next/dist/compiled/@vercel/nft");

nodeFileTrace([load.resolve("next")], {
  base: process.cwd(),
  processCwd: process.cwd(),
  ignore: ["**/.next/**", "**/*.map"],
}).then(({ fileList }) => {
  process.stdout.write(JSON.stringify([...fileList]));
});
