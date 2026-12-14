// add-chinese.mjs: adds a Simplified Chinese (zh) interface to the CRM.
//
// Run from the CRM folder (D:\WhatsApp CRM\wacrm):
//     node rebrand\add-chinese.mjs
//
// It builds messages/zh.json from the English file plus the Chinese
// translations in rebrand/zh-translations.json (anything not translated yet
// stays in English, so nothing breaks), and registers "zh" as a language.
// Safe to run again, e.g. after adding more translations or rebranding.
// Then set NEXT_PUBLIC_APP_LOCALE=zh (in .env.local and in Vercel).

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = process.cwd();
const HERE = path.dirname(fileURLToPath(import.meta.url));
const f = (rel) => path.join(ROOT, rel);
const results = [];
let problems = 0;

if (!fs.existsSync(f("package.json")) || !fs.existsSync(f("messages/en.json"))) {
  console.error("\n✗ Run this from the CRM folder (the one with package.json and messages\\en.json).");
  process.exit(1);
}

// ---------- 1) messages/zh.json ----------
{
  const en = JSON.parse(fs.readFileSync(f("messages/en.json"), "utf8"));
  const zhSrc = path.join(HERE, "zh-translations.json");
  if (!fs.existsSync(zhSrc)) {
    console.error("\n✗ zh-translations.json is missing next to add-chinese.mjs.");
    process.exit(1);
  }
  const tr = JSON.parse(fs.readFileSync(zhSrc, "utf8"));

  let translated = 0;
  let total = 0;
  // English is the base; a translation is used only where the same key exists in English.
  const merge = (base, over) => {
    if (typeof base === "string") {
      total++;
      if (typeof over === "string") {
        translated++;
        return over;
      }
      return base;
    }
    const out = {};
    for (const k of Object.keys(base)) out[k] = merge(base[k], over && typeof over === "object" ? over[k] : undefined);
    return out;
  };
  const zh = merge(en, tr);

  // Keep the brand name in step with the English file (set by rebrand.mjs).
  const brand = en?.Sidebar?.title;
  if (brand) {
    zh.Sidebar.title = brand;
    if (zh.SignupPage) zh.SignupPage.desc = `开始使用 ${brand}`;
  }

  const outText = JSON.stringify(zh, null, 2) + "\n";
  const before = fs.existsSync(f("messages/zh.json")) ? fs.readFileSync(f("messages/zh.json"), "utf8") : "";
  if (before !== outText) fs.writeFileSync(f("messages/zh.json"), outText, "utf8");
  results.push(`${before !== outText ? "✓ changed " : "• already ok"}  messages/zh.json  (${translated} of ${total} texts in Chinese, rest English)`);
}

// ---------- 2) register "zh" in the code ----------
function patch(rel, what, fn) {
  if (!fs.existsSync(f(rel))) {
    results.push(`! missing    ${rel}`);
    problems++;
    return;
  }
  const s = fs.readFileSync(f(rel), "utf8");
  const out = fn(s);
  if (out === null) {
    results.push(`! not found  ${rel}  (${what}). Tell Claude.`);
    problems++;
  } else if (out === s) {
    results.push(`• already ok  ${rel}  (${what})`);
  } else {
    fs.writeFileSync(f(rel), out, "utf8");
    results.push(`✓ changed   ${rel}  (${what})`);
  }
}

// add "zh" to a list like ['en', 'pt', 'es', 'ko'] or ["en", "pt", "es", "ko"]
function addToLocaleList(s) {
  const re = /\[\s*(['"])en\1\s*,\s*\1pt\1\s*,\s*\1es\1\s*,\s*\1ko\1((?:\s*,\s*\1[a-z]{2}\1)*)\s*\]/;
  const m = s.match(re);
  if (!m) return null;
  if (/zh/.test(m[0])) return s;
  const q = m[1];
  return s.replace(re, (all) => all.replace(/\s*\]$/, `, ${q}zh${q}]`));
}

patch("src/i18n/request.ts", "supported languages", addToLocaleList);
patch("next.config.ts", "language for the build", addToLocaleList);
patch("src/lib/i18n/translate.ts", "server-side texts", addToLocaleList);

patch("src/i18n/date-locale.ts", "Chinese dates", (s) => {
  if (s.includes("zhCN")) return s;
  const imp = /import\s*\{([^}]*)\}\s*from\s*['"]date-fns\/locale['"];?/;
  const map = /const dateLocales: Record<string, Locale> = \{([^}]*)\};/;
  if (!imp.test(s) || !map.test(s)) return null;
  return s
    .replace(imp, (all, names) => all.replace(names, ` ${names.trim()}, zhCN `))
    .replace(map, (all, body) => all.replace(body, ` ${body.trim()}, zh: zhCN `));
});

patch("src/lib/i18n/format-locale.ts", "Chinese number format", (s) => {
  if (/\bzh:\s*"zh-CN"/.test(s)) return s;
  const re = /(const BY_APP_LOCALE: Record<string, string> = \{)/;
  if (!re.test(s)) return null;
  return s.replace(re, `$1\n  zh: "zh-CN",`);
});

console.log("\nAdd Chinese (zh):\n");
for (const r of results) console.log("  " + r);
if (problems) {
  console.log(`\n${problems} step(s) need attention. Send Claude a screenshot of this.\n`);
} else {
  console.log(`\nDone. Next:
  1. In .env.local set:  NEXT_PUBLIC_APP_LOCALE=zh
  2. Test:  npm run build   (must finish without errors), then  npm run dev
  3. In Vercel set NEXT_PUBLIC_APP_LOCALE = zh, then commit and push.\n`);
}
