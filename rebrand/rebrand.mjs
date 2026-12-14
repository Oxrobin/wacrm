// rebrand.mjs: give the CRM a client's name, logo and colour.
//
// Run it from the CRM folder (D:\WhatsApp CRM\wacrm):
//     node rebrand\rebrand.mjs
//
// To rebrand for another client later, change the three settings
// below, put the client's logo in rebrand\brand-logo.svg and run it again.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// ---------------- SETTINGS ----------------
const BRAND_NAME = "Sunvolt Sales Hub";   // name shown in the sidebar, tab title, sign-up page
const THEME = "amber";                    // violet | emerald | cobalt | amber | rose
const ICON_COLOR = "#F59E0B";             // browser-tab icon background
// ------------------------------------------

const ROOT = process.cwd();
const HERE = path.dirname(fileURLToPath(import.meta.url));
const results = [];

function file(rel) {
  return path.join(ROOT, rel);
}
function must(rel) {
  if (!fs.existsSync(file(rel))) {
    console.error(`\n✗ Can't find ${rel}. Run this from the CRM folder (the one with package.json).`);
    process.exit(1);
  }
}
function note(rel, changed, what) {
  results.push(`${changed ? "✓ changed " : "• already ok"}  ${rel}  (${what})`);
}

must("package.json");

// 1) Language file: sidebar title, sign-up text, and the word "wacrm" in visible text
{
  const rel = "messages/en.json";
  must(rel);
  const raw = fs.readFileSync(file(rel), "utf8");
  const json = JSON.parse(raw);
  let changed = false;
  if (json.Sidebar && json.Sidebar.title !== BRAND_NAME) {
    json.Sidebar.title = BRAND_NAME;
    changed = true;
  }
  if (json.SignupPage && json.SignupPage.desc !== `Get started with ${BRAND_NAME}`) {
    json.SignupPage.desc = `Get started with ${BRAND_NAME}`;
    changed = true;
  }
  // Replace the stand-alone word "wacrm" in visible text (not in links, keys or file names).
  const wordRe = /(?<![\w./@-])wacrm(?![\w@-]|\.\w)/g;
  const walk = (o) => {
    for (const k of Object.keys(o)) {
      const v = o[k];
      if (typeof v === "string" && wordRe.test(v) && !/https?:\/\//.test(v)) {
        o[k] = v.replace(wordRe, BRAND_NAME);
        changed = true;
      } else if (v && typeof v === "object") {
        walk(v);
      }
      wordRe.lastIndex = 0;
    }
  };
  walk(json);
  if (changed) fs.writeFileSync(file(rel), JSON.stringify(json, null, 2) + "\n", "utf8");
  note(rel, changed, "app name");
}

// 1b) Chinese language file, if it exists (made by add-chinese.mjs)
{
  const rel = "messages/zh.json";
  if (fs.existsSync(file(rel))) {
    const zh = JSON.parse(fs.readFileSync(file(rel), "utf8"));
    let changed = false;
    if (zh.Sidebar && zh.Sidebar.title !== BRAND_NAME) { zh.Sidebar.title = BRAND_NAME; changed = true; }
    if (zh.SignupPage && zh.SignupPage.desc !== `开始使用 ${BRAND_NAME}`) { zh.SignupPage.desc = `开始使用 ${BRAND_NAME}`; changed = true; }
    if (changed) fs.writeFileSync(file(rel), JSON.stringify(zh, null, 2) + "\n", "utf8");
    note(rel, changed, "app name (Chinese)");
  }
}

// 2) Logo file
{
  const src = path.join(HERE, "brand-logo.svg");
  const rel = "public/brand-logo.svg";
  if (!fs.existsSync(src)) {
    console.error(`\n✗ brand-logo.svg is missing next to rebrand.mjs.`);
    process.exit(1);
  }
  const before = fs.existsSync(file(rel)) ? fs.readFileSync(file(rel), "utf8") : "";
  const logo = fs.readFileSync(src, "utf8");
  const changed = before !== logo;
  if (changed) fs.writeFileSync(file(rel), logo, "utf8");
  note(rel, changed, "logo image");
}

// 3) Sidebar: swap the purple chat icon for the logo image
{
  const rel = "src/components/layout/sidebar.tsx";
  must(rel);
  let s = fs.readFileSync(file(rel), "utf8");
  const oldBlock =
    /<div className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">\s*<MessageSquare className="h-4 w-4" \/>\s*<\/div>/;
  let changed = false;
  if (oldBlock.test(s)) {
    s = s.replace(
      oldBlock,
      `{/* eslint-disable-next-line @next/next/no-img-element */}\n            <img src="/brand-logo.svg" alt="" className="h-8 w-8 rounded-lg" />`
    );
    changed = true;
    fs.writeFileSync(file(rel), s, "utf8");
  } else if (!s.includes('src="/brand-logo.svg"')) {
    console.warn(`! Couldn't find the logo spot in ${rel}. The rest still works; tell Claude.`);
  }
  note(rel, changed, "sidebar logo");
}

// 4) Browser tab title
{
  const rel = "src/app/layout.tsx";
  must(rel);
  let s = fs.readFileSync(file(rel), "utf8");
  const before = s;
  s = s.replace(/(title:\s*\{\s*default:\s*)"[^"]*"/, `$1${JSON.stringify(BRAND_NAME)}`);
  s = s.replace(/(template:\s*)"%s — [^"]*"/, `$1${JSON.stringify("%s — " + BRAND_NAME)}`);
  const changed = s !== before;
  if (changed) fs.writeFileSync(file(rel), s, "utf8");
  note(rel, changed, "tab title");
}

// 5) Default colour theme
{
  const rel = "src/lib/themes.ts";
  must(rel);
  let s = fs.readFileSync(file(rel), "utf8");
  const before = s;
  s = s.replace(/(export const DEFAULT_THEME: ThemeId = )"[a-z]+"/, `$1${JSON.stringify(THEME)}`);
  const changed = s !== before;
  if (changed) fs.writeFileSync(file(rel), s, "utf8");
  note(rel, changed, `default colour = ${THEME}`);
}

// 6) Browser tab icon (coloured square with the brand's first letter)
{
  const rel = "src/app/icon.tsx";
  must(rel);
  const letter = BRAND_NAME.trim().charAt(0).toUpperCase();
  const content = `import { ImageResponse } from "next/og";

// Browser-tab icon, generated by rebrand/rebrand.mjs.
export const runtime = "edge";
export const size = { width: 32, height: 32 };
export const contentType = "image/png";

export default function Icon() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: ${JSON.stringify(ICON_COLOR)},
          borderRadius: 6,
          color: "#ffffff",
          fontSize: 22,
          fontWeight: 700,
        }}
      >
        ${letter}
      </div>
    ),
    { ...size },
  );
}
`;
  const before = fs.readFileSync(file(rel), "utf8");
  const changed = before !== content;
  if (changed) fs.writeFileSync(file(rel), content, "utf8");
  note(rel, changed, "tab icon");
}

console.log(`\nRebrand to "${BRAND_NAME}":\n`);
for (const r of results) console.log("  " + r);
console.log(`\nDone. Restart "npm run dev" to see it locally, then commit and push to update the online version.\n`);
