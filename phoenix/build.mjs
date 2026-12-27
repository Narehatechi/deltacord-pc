/*
 * Deltacord for Phoenix
 * Copyright (c) 2026 Narehatechi and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// Bundles the app into dist/ (run from anywhere: node phoenix/build.mjs).

import { build } from "esbuild";
import { copyFileSync, mkdirSync, writeFileSync } from "fs";
import { dirname, join } from "path";
import { fileURLToPath } from "url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const dist = join(here, "dist");
mkdirSync(dist, { recursive: true });

const common = { bundle: true, minify: false, sourcemap: false, logLevel: "info", target: "es2022", legalComments: "none" };

await build({ ...common, entryPoints: [join(here, "src/main.ts")], outfile: join(dist, "main.js"), platform: "node", format: "cjs", external: ["electron"] });
await build({ ...common, entryPoints: [join(here, "src/preload.ts")], outfile: join(dist, "preload.js"), platform: "node", format: "cjs", external: ["electron"] });
for (const page of ["panel", "log"]) {
    await build({ ...common, entryPoints: [join(here, `src/ui/${page}.ts`)], outfile: join(dist, `${page}.js`), platform: "browser", format: "iife" });
    copyFileSync(join(here, `src/ui/${page}.html`), join(dist, `${page}.html`));
}
copyFileSync(join(here, "src/ui/ui.css"), join(dist, "ui.css"));
copyFileSync(join(root, "src/deltacordplugins/partyHud/style.css"), join(dist, "style.css"));
copyFileSync(join(root, "src/splash/DeterminationMono.ttf"), join(dist, "DeterminationMono.ttf"));

// The icon, drawn on whole pixels.
const { heartPng } = await import("./dist/heart-icon.mjs").catch(async () => {
    await build({ ...common, entryPoints: [join(here, "src/heart.ts")], outfile: join(dist, "heart-icon.mjs"), platform: "node", format: "esm" });
    return import("./dist/heart-icon.mjs");
});
mkdirSync(join(here, "build"), { recursive: true });
writeFileSync(join(here, "build/icon.png"), heartPng(256));
