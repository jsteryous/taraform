#!/usr/bin/env node
/**
 * check-css.mjs
 *
 * Audits className references across all JSX/JS files against class definitions
 * in src/index.css. Reports:
 *   - Classes used in JSX but not defined in CSS  (exit 1 — these are bugs)
 *   - Classes defined in CSS but not found in JSX (informational — may be dead)
 *
 * Usage:  node scripts/check-css.mjs
 * Flags:  --missing-only   Skip the dead-CSS section
 */

import { readFileSync, readdirSync, statSync } from 'fs';
import { join, extname, relative } from 'path';
import { fileURLToPath } from 'url';
import { dirname } from 'path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT      = join(__dirname, '..');
const SRC       = join(ROOT, 'src');
const CSS_FILE  = join(SRC, 'index.css');
const MISSING_ONLY = process.argv.includes('--missing-only');

// ─── Classes that are genuinely dynamic (built at runtime from data) ──────────
// Script can't know the full set of generated names — suppress false positives.
const DYNAMIC_PREFIXES = [
  'status-',  // getStatusClass() generates e.g. status-new-lead
  'bar-',     // getStatusClass() also returns bar-* for the color sidebar
  'swatch-',  // swatch-${theme} in Header.jsx theme picker
];

// Applied to <body> or <html> by JS, never appear in JSX className
const APPLIED_TO_BODY = new Set(['theme-light', 'theme-dark', 'theme-dim']);

// ─── Helpers ──────────────────────────────────────────────────────────────────
function isValidClassName(str) {
  // Must start with a letter, contain only letters/digits/hyphens (no underscores),
  // and not end with a hyphen (filters partial dynamic prefixes like "status-")
  return /^[a-zA-Z][a-zA-Z\d-]*[a-zA-Z\d]$|^[a-zA-Z\d]$/.test(str);
}

function isDynamic(cls) {
  return DYNAMIC_PREFIXES.some(p => cls.startsWith(p)) || APPLIED_TO_BODY.has(cls);
}

function splitAndAdd(str, target, file) {
  for (const cls of str.trim().split(/\s+/)) {
    if (cls && isValidClassName(cls) && !isDynamic(cls)) {
      if (!target.has(cls)) target.set(cls, new Set());
      target.get(cls).add(file);
    }
  }
}

// ─── Extract all class selectors defined in CSS ───────────────────────────────
function extractCssClasses(css) {
  const classes = new Set();
  // Only match selectors that start with a letter — avoids matching numeric
  // values like 0.5rem, 0.02em, etc. which also contain a dot.
  const re = /\.([a-zA-Z][a-zA-Z\d-]*)/g;
  let m;
  while ((m = re.exec(css)) !== null) {
    classes.add(m[1]);
  }
  return classes;
}

// ─── Extract statically-knowable className values from a JSX/JS file ─────────
function extractUsedClasses(src, filePath, target) {
  function add(str) { splitAndAdd(str, target, filePath); }

  function extractFromExpr(expr) {
    // Strip comparison operands — e.g. `entry.type === 'offer'` should not
    // yield 'offer' as a class name. Remove strings that are the RHS/LHS of
    // === !== == != so only ternary result values remain.
    const stripped = expr
      .replace(/[!=]=+\s*['"][^'"]*['"]/g, '')  // after === or !==
      .replace(/['"][^'"]*['"]\s*[!=]=+/g, ''); // before === or !==
    const qRe = /['"]([^'"]*)['"]/g;
    let m;
    while ((m = qRe.exec(stripped)) !== null) add(m[1]);
  }

  let m;

  // 1. className="foo bar"  or  className='foo bar'
  const staticRe = /className=["']([^"']+)["']/g;
  while ((m = staticRe.exec(src)) !== null) add(m[1]);

  // 2. className={`template ${expr} literal`}
  const tplRe = /className=\{`([\s\S]*?)`\}/g;
  while ((m = tplRe.exec(src)) !== null) {
    const tpl = m[1];
    // Static string fragments between ${...} interpolations
    for (const part of tpl.split(/\$\{[^}]+\}/)) add(part);
    // String literals inside ${...} (ternary branches, etc.)
    const exprRe = /\$\{([^}]+)\}/g;
    let em;
    while ((em = exprRe.exec(tpl)) !== null) extractFromExpr(em[1]);
  }

  // 3. className={expr}  — non-template brace expressions
  //    Catches: className={cond ? 'foo' : 'bar'}, className={'foo bar'}
  //    The [^`] guard avoids re-matching template literals already handled above.
  const exprRe = /className=\{([^`\n][^}]*)\}/g;
  while ((m = exprRe.exec(src)) !== null) extractFromExpr(m[1]);
}

// ─── Walk src directory for JSX/JS files ─────────────────────────────────────
function collectFiles(dir) {
  const files = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      files.push(...collectFiles(full));
    } else if (['.jsx', '.js'].includes(extname(entry))) {
      files.push(full);
    }
  }
  return files;
}

// ─── Raw font-size check: flag any font-size using a bare rem value ───────────
// Allowed one-offs (decorative sizes outside the token scale)
const ALLOWED_RAW_FONTSIZES = new Set(['1.125rem', '1.375rem', '1.75rem', '2.5rem']);

function checkRawFontSizes(css) {
  const violations = [];
  const re = /font-size\s*:\s*([\d.]+rem)/g;
  let m;
  while ((m = re.exec(css)) !== null) {
    if (!ALLOWED_RAW_FONTSIZES.has(m[1])) {
      // Find approximate line number
      const line = css.slice(0, m.index).split('\n').length;
      violations.push({ value: m[1], line });
    }
  }
  return violations;
}

// ─── Off-scale spacing / radius / inline font-size ───────────────────────────
// Spacing (padding/margin/gap) uses --space-*, corners --radius-*, and inline
// fontSize --text-*, in CSS and in style={{}} alike. Hairline nudges under 0.2rem and
// layout sizes over 2.25rem are allowed; so are 0 and percentages.
const SPACE_CSS = /(?<![-\w])(padding(?:-top|-bottom|-left|-right)?|margin(?:-top|-bottom|-left|-right)?|gap|row-gap|column-gap|border-radius)\s*:\s*([^;{}]+)/g;
const SPACE_JS  = /\b(padding(?:Top|Bottom|Left|Right)?|margin(?:Top|Bottom|Left|Right)?|gap|rowGap|columnGap|borderRadius|fontSize)\s*:\s*'([^']+)'/g;
function offScale(prop, value) {
  const radius = /radius/i.test(prop), font = prop === 'fontSize';
  return value.split(/\s+/).some(v => {
    let m;
    if (font) return /^[\d.]+(rem|px|em)$/.test(v) && !ALLOWED_RAW_FONTSIZES.has(v);
    if (radius) return (m = /^(\d+)px$/.exec(v)) && +m[1] > 0;
    if ((m = /^-?([\d.]+)rem$/.exec(v))) return +m[1] >= 0.2 && +m[1] <= 2.25;
    return false;
  });
}
function checkScale(text, re, file) {
  const out = [];
  let m;
  while ((m = re.exec(text)) !== null) {
    if (offScale(m[1], m[2].trim())) out.push({ file, line: text.slice(0, m.index).split('\n').length, decl: `${m[1]}: ${m[2].trim()}` });
  }
  return out;
}

// ─── Main ─────────────────────────────────────────────────────────────────────
const css     = readFileSync(CSS_FILE, 'utf-8');
const defined = extractCssClasses(css);

// Map<className → Set<filePath>>
const used = new Map();
for (const file of collectFiles(SRC)) {
  extractUsedClasses(readFileSync(file, 'utf-8'), relative(ROOT, file), used);
}

// Missing: in JSX but not in CSS
const missing = [...used.entries()]
  .filter(([cls]) => !defined.has(cls))
  .sort(([a], [b]) => a.localeCompare(b));

// Dead: in CSS but not in JSX (informational only)
const usedSet = new Set(used.keys());
const dead = [...defined]
  .filter(cls => !usedSet.has(cls) && !isDynamic(cls) && !APPLIED_TO_BODY.has(cls))
  .sort();

const rawFontSizeViolations = checkRawFontSizes(css);
const rootEnd = css.indexOf('/* Search input theming */');
const scaleViolations = [
  ...checkScale(css.slice(rootEnd), SPACE_CSS, 'src/index.css').map(v => ({ ...v, line: v.line + css.slice(0, rootEnd).split('\n').length - 1 })),
  ...collectFiles(SRC).filter(f => f.endsWith('.jsx')).flatMap(f => checkScale(readFileSync(f, 'utf-8'), SPACE_JS, relative(ROOT, f))),
];

// ─── Output ───────────────────────────────────────────────────────────────────
let exitCode = 0;

if (rawFontSizeViolations.length > 0) {
  exitCode = 1;
  console.log(`\n❌  ${rawFontSizeViolations.length} raw rem font-size(s) in CSS — use a --text-* token instead:\n`);
  for (const { value, line } of rawFontSizeViolations) {
    console.log(`  ${value}  (line ${line})`);
  }
}

if (scaleViolations.length > 0) {
  exitCode = 1;
  console.log(`\n❌  ${scaleViolations.length} off-scale size(s) — use --space-*, --radius-* or --text-*:\n`);
  for (const { file, line, decl } of scaleViolations) console.log(`  ${file}:${line}  ${decl}`);
}

if (missing.length > 0) {
  exitCode = 1;
  console.log(`\n❌  ${missing.length} class(es) used in JSX but not defined in CSS:\n`);
  for (const [cls, files] of missing) {
    console.log(`  .${cls}`);
    for (const f of [...files].sort()) console.log(`    ↳ ${f}`);
  }
}

if (!MISSING_ONLY && dead.length > 0) {
  console.log(`\n⚠️   ${dead.length} class(es) defined in CSS with no JSX reference (may be dead):\n`);
  // Print in columns of 4 for readability
  const col = 30;
  for (let i = 0; i < dead.length; i += 4) {
    console.log('  ' + dead.slice(i, i + 4).map(c => (`.${c}`).padEnd(col)).join(''));
  }
}

if (missing.length === 0) {
  console.log(`\n✅  No missing CSS classes — all JSX className references are defined.\n`);
}

process.exit(exitCode);
