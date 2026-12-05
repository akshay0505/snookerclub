// Regenerates PWA icons from public/logo.png. macOS only (uses `sips`). Run: pnpm icons
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync } from "node:fs";

const src = "public/logo.png";
const tmp = "public/icons/_square.png";
mkdirSync("public/icons", { recursive: true });
copyFileSync(src, tmp);
// The mark sits roughly in a 920px square inside the 1080x1350 canvas.
execFileSync("sips", ["-c", "920", "920", "--cropOffset", "185", "160", tmp], { stdio: "ignore" });
for (const [name, size] of [
  ["icon-512.png", 512],
  ["icon-192.png", 192],
  ["apple-touch-icon.png", 180],
  ["favicon-32.png", 32],
]) {
  copyFileSync(tmp, `public/icons/${name}`);
  execFileSync("sips", ["-z", String(size), String(size), `public/icons/${name}`], {
    stdio: "ignore",
  });
}
execFileSync("rm", [tmp]);
console.log("icons written to public/icons");
