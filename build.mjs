#!/usr/bin/env node
/**
 * Build html-tags.com into dist/.
 *
 * Steps: clean dist/, copy static/ verbatim, then generate from data/tags/*.json:
 * dist/tags/<slug>.html (one per element), dist/tags/index.html (explorer),
 * dist/cheatsheet.html, dist/sitemap.xml, and inject the tag grid into
 * dist/index.html between the TAG-GRID markers.
 *
 * Run: pnpm build   (Node >= 22, no dependencies)
 */
import { readFileSync, writeFileSync, rmSync, mkdirSync, cpSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";

const ROOT = dirname(fileURLToPath(import.meta.url));
const DIST = join(ROOT, "dist");
const BASE = "https://html-tags.com";
const LAST_VERIFIED = "2026-12-18";
const REPO = "https://github.com/mikezupper/html-tags-com";
const SKILL_REPO = "https://github.com/mikezupper/semantic-html-skill";

const CATEGORY_ORDER = [
  "Document structure", "Sectioning & landmarks", "Grouping content",
  "Inline text semantics", "Edits", "Media & embedded content",
  "Tables", "Forms", "Interactive", "Scripting",
];
const DATA_FILES = [
  "document", "sectioning", "grouping", "text", "edits",
  "media", "tables", "forms", "interactive-scripting",
];
const BADGE = {
  widely: "Baseline: Widely available",
  newly: "Baseline: Newly available",
  limited: "Experimental — limited availability",
};
const EXAMPLE_TITLES = {
  "field-guide.html": "the full-vocabulary field guide",
  "recipe.html": "the recipe example",
  "glossary.html": "the glossary example",
  "terminal-manual.html": "the CLI manual example",
  "conference-schedule.html": "the conference schedule example",
  "world-poetry.html": "the poetry anthology example",
  "help-center.html": "the help center example",
  "product-order.html": "the product order example",
  "release-notes.html": "the release notes example",
};

// Which data file each tag came from, so a tag page's lastmod tracks its own source.
const tagSource = new Map();

function loadTags() {
  const tags = DATA_FILES.flatMap((name) => {
    const rel = `data/tags/${name}.json`;
    const group = JSON.parse(readFileSync(join(ROOT, rel), "utf8"));
    for (const t of group) tagSource.set(t.slug, rel);
    return group;
  });
  const order = new Map(CATEGORY_ORDER.map((c, i) => [c, i]));
  tags.sort((a, b) => order.get(a.category) - order.get(b.category));
  return tags;
}

// Sitemap <lastmod> and JSON-LD dateModified come from the last commit that touched
// a page's own sources, so a date moves only when that page actually changed. The
// two easy alternatives are both lies Google learns to ignore: a frozen sitewide
// date claims nothing changed on pages that did, and stamping every page with the
// build date claims all 125 changed on every deploy.
//
// For generated pages (tag pages, the explorer, the cheat sheet, the home grid) the
// templates in this file are a content source as real as the JSON: the Jul 30
// canonical flip lived entirely here and rewrote every one of them. So build.mjs
// counts for those. Pages under static/ are copied verbatim and track only their own
// file — the build's one edit to them, the ?v= cache-buster on the stylesheet href,
// is not a content change and must not re-date the whole site.
const gitDateCache = new Map();

function git(...args) {
  try {
    return execFileSync("git", args,
      { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return null; // No git, or not a repo.
  }
}

// A shallow clone is worse than no git at all here, and silently so. Its boundary
// commit has no reachable parent, so git cannot diff against anything and reports
// EVERY path as last modified by that commit — `git log -1 -- any/file` returns the
// deploy date. Dates still arrive, all of them wrong in the same direction, which
// looks exactly like success. Cloudflare Pages clones shallow, so trusting git here
// stamped all 125 URLs with the build date on every deploy. Refuse the data outright.
//
// So deepen the clone here instead of relying on the deploy's build command to do
// it: that command lives in the Cloudflare dashboard, where the fetch was dropped
// once already and the sitemap froze without any build failing. If the fetch
// cannot run (no network, no remote), the clone stays shallow and the refusal
// below still applies.
const isShallow = () => git("rev-parse", "--is-shallow-repository") === "true";
if (isShallow()) {
  console.log("shallow clone — fetching full history for per-page dates");
  git("fetch", "--unshallow", "--quiet");
}
const SHALLOW = isShallow();

function gitDate(...relPaths) {
  if (SHALLOW) return null;
  const key = relPaths.join("\0");
  if (gitDateCache.has(key)) return gitDateCache.get(key);
  const out = git("log", "-1", "--format=%cs", "--", ...relPaths);
  const date = out && /^\d{4}-\d{2}-\d{2}$/.test(out) ? out : null;
  gitDateCache.set(key, date);
  return date;
}

// Most recent of the given dates, or null when git told us nothing about any of
// them — callers fall back to LAST_VERIFIED. Staying null rather than substituting
// here keeps "git had no answer" distinguishable from "git said 2026-07-24".
// ISO dates sort lexically, so a plain sort is a date sort.
const newest = (...dates) => dates.filter(Boolean).sort().at(-1) ?? null;

function exampleFiles() {
  return readdirSync(join(ROOT, "static", "examples"))
    .filter((f) => f.endsWith(".html") && f !== "index.html").sort();
}

function lastmodMap(tags) {
  const m = new Map();
  const dataPaths = DATA_FILES.map((n) => `data/tags/${n}.json`);
  // The explorer and cheat sheet are generated wholesale from the tag data; the
  // home page is a static shell with the same data injected into its grid.
  const allData = gitDate(...dataPaths);
  const tpl = gitDate("build.mjs");
  m.set(`${BASE}/`, newest(gitDate("static/index.html"), allData, tpl));
  m.set(`${BASE}/tags/`, newest(allData, tpl));
  m.set(`${BASE}/cheatsheet`, newest(allData, tpl));
  m.set(`${BASE}/field-guide`, newest(gitDate("static/field-guide.html")));
  m.set(`${BASE}/examples/`, newest(gitDate("static/examples/index.html")));
  for (const f of exampleFiles()) {
    m.set(`${BASE}/examples/${f.replace(/\.html$/, "")}`,
      newest(gitDate(`static/examples/${f}`)));
  }
  for (const t of tags) {
    m.set(`${BASE}/tags/${t.slug}`, newest(gitDate(tagSource.get(t.slug)), tpl));
  }
  return m;
}

const esc = (s) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const escAttr = (s) => esc(s).replaceAll('"', "&quot;");


function primaryNav(prefix, current) {
  const items = [
    ["All tags", `${prefix}tags/`, "tags"],
    ["Examples", `${prefix}examples/`, "examples"],
    ["Field guide", `${prefix}field-guide`, "field-guide"],
    ["Cheat sheet", `${prefix}cheatsheet`, "cheatsheet"],
    ["GitHub", REPO, "github"],
  ];
  const lis = items.map(([label, href, key]) => {
    const cur = key === current ? ' aria-current="page"' : "";
    const rel = key === "github" ? ' rel="external"' : "";
    return `        <li><a href="${href}"${cur}${rel}>${label}</a></li>`;
  }).join("\n");
  return `    <nav aria-label="Primary">\n      <ul>\n${lis}\n      </ul>\n    </nav>`;
}

const TOGGLE = `    <p>
      <input type="checkbox" id="css-toggle" checked>
      <label for="css-toggle">Styled view</label>
    </p>`;

const SITE_FOOTER = `  <footer>
    <p><small>Every page on this site validates against the
    <a href="https://validator.w3.org/nu/">Nu HTML Checker</a> with zero errors and
    zero warnings — <a href="${REPO}/actions">checked in CI on every commit</a>.
    View source: the markup <em>is</em> the documentation.
    <a href="${REPO}">Contribute on GitHub</a>.</small></p>
    <p><small>Verified against the
    <a href="https://html.spec.whatwg.org/multipage/">HTML Living Standard</a> on
    <time datetime="${LAST_VERIFIED}">${LAST_VERIFIED}</time>.
    Text licensed <a href="https://creativecommons.org/licenses/by/4.0/" rel="license">CC BY 4.0</a>.</small></p>
  </footer>`;

function pageHead(title, desc, canonical, cssHref, jsonld) {
  const ld = jsonld
    ? `  <script type="application/ld+json">\n${JSON.stringify(jsonld, null, 1)}\n  </script>\n`
    : "";
  return `<!doctype html>
<html lang="en" dir="ltr">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${esc(title)}</title>
  <meta name="description" content="${escAttr(desc)}">
  <link rel="canonical" href="${canonical}">
  <link rel="stylesheet" href="${cssHref}">
${ld}</head>`;
}

function attrRows(attributes) {
  return attributes.map((a) => {
    const [name, d] = a.includes(" — ") ? a.split(" — ", 2) : [a, ""];
    return `          <dt><code>${esc(name)}</code></dt>\n          <dd>${esc(d)}</dd>`;
  }).join("\n");
}

function catAnchor(cat) {
  return cat.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

function relatedTagsSection(t, tags) {
  const siblings = tags.filter((x) => x.category === t.category && x.slug !== t.slug)
    .sort((a, b) => a.display.localeCompare(b.display));
  if (!siblings.length) return "";
  const shown = siblings.slice(0, 8);
  const items = shown.map((x) => `          <li><a href="${x.slug}">`
    + `<code>&lt;${esc(x.display)}&gt;</code></a></li>`).join("\n");
  const seeAll = shown.length < siblings.length
    ? `\n        <p><a href="./#${catAnchor(t.category)}">See all `
      + `${siblings.length + 1} tags in ${esc(t.category)} →</a></p>`
    : "";
  return `
      <section aria-labelledby="related-tags-h">
        <h2 id="related-tags-h">Related tags</h2>
        <p>Other elements in <strong>${esc(t.category)}</strong>:</p>
        <ul>
${items}
        </ul>${seeAll}
      </section>`;
}

function tagPage(t, tags, lastmod) {
  const disp = t.display;
  const name = `&lt;${esc(disp)}&gt;`;
  const desc = `The HTML <${disp}> element: ${t.summary} When to use it, when to `
    + "avoid it, key attributes, a live example, and authoritative references.";
  const canonical = `${BASE}/tags/${t.slug}`;
  const jsonld = {
    "@context": "https://schema.org",
    "@graph": [
      { "@type": "TechArticle",
        headline: `The HTML <${disp}> element`,
        description: t.summary,
        dateModified: lastmod.get(canonical) ?? LAST_VERIFIED,
        mainEntityOfPage: canonical },
      { "@type": "BreadcrumbList", itemListElement: [
        { "@type": "ListItem", position: 1, name: "html-tags.com", item: `${BASE}/` },
        { "@type": "ListItem", position: 2, name: "Tags", item: `${BASE}/tags/` },
        { "@type": "ListItem", position: 3, name: disp, item: canonical }] },
    ],
  };

  let attrsSection = "";
  if (t.attributes.length) {
    attrsSection = `
      <section aria-labelledby="attrs-h">
        <h2 id="attrs-h">Key attributes</h2>
        <dl>
${attrRows(t.attributes)}
        </dl>
      </section>`;
  }

  let exampleSection = "";
  if (t.snippet) {
    const live = t.render ? `
          <div>
${t.snippet}
          </div>` : "";
    const caption = t.render
      ? "Rendered live above, source below."
      : "Source — this snippet needs a fuller context to render.";
    exampleSection = `
      <section aria-labelledby="example-h">
        <h2 id="example-h">Example</h2>
        <figure>${live}
          <pre><code>${esc(t.snippet)}</code></pre>
          <figcaption>${caption}</figcaption>
        </figure>
      </section>`;
  }

  let exampleLink = "";
  if (t.example) {
    const href = t.example === "field-guide.html" ? "../field-guide" : `../examples/${t.example.replace(/\.html$/, "")}`;
    exampleLink = `\n          <li><a href="${href}">See it used in context in `
      + `${EXAMPLE_TITLES[t.example]}</a></li>`;
  }

  return `${pageHead(`<${disp}> — when and how to use it · HTML Tags`, desc, canonical, "../styles/tag.css", jsonld)}
<body>
  <a href="#main">Skip to main content</a>
  <header>
    <p><a href="../">html-tags.com</a></p>
${TOGGLE}
${primaryNav("../", "")}
    <nav aria-label="Breadcrumb">
      <ol>
        <li><a href="../">Home</a></li>
        <li><a href="./">Tags</a></li>
        <li><a href="" aria-current="page">${name}</a></li>
      </ol>
    </nav>
  </header>
  <main id="main">
    <article>
      <header>
        <hgroup>
          <h1><code>${name}</code></h1>
          <p>${esc(t.summary)}</p>
        </hgroup>
        <p><data value="${t.baseline}">${esc(BADGE[t.baseline])}</data> ·
           <data value="${escAttr(t.category)}">${esc(t.category)}</data></p>
      </header>

      <section aria-labelledby="use-h">
        <h2 id="use-h">When to use it</h2>
        <p>${esc(t.use)}</p>
      </section>

      <section aria-labelledby="avoid-h">
        <h2 id="avoid-h">When not to</h2>
        <p>${esc(t.avoid)}</p>
      </section>
${attrsSection}${exampleSection}
${relatedTagsSection(t, tags)}

      <section aria-labelledby="refs-h">
        <h2 id="refs-h">Authoritative references</h2>
        <ul>
          <li><a href="https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/${t.mdn}" rel="external">MDN: the ${name} element</a></li>
          <li><a href="${t.spec}" rel="external">Specification entry</a></li>${exampleLink}
        </ul>
      </section>
    </article>
  </main>
${SITE_FOOTER}
</body>
</html>
`;
}

function gridMarkup(tags, hrefPrefix, headingLevel) {
  const h = `h${headingLevel}`;
  const out = [];
  for (const cat of CATEGORY_ORDER) {
    out.push(`        <${h} id="${catAnchor(cat)}">${esc(cat)}</${h}>`);
    out.push("        <ul>");
    for (const t of tags.filter((x) => x.category === cat)) {
      out.push(`          <li><a href="${hrefPrefix}${t.slug}">`
        + `<code>&lt;${esc(t.display)}&gt;</code></a></li>`);
    }
    out.push("        </ul>");
  }
  return out.join("\n");
}

function explorerPage(tags, lastmod) {
  const jsonld = {
    "@context": "https://schema.org", "@type": "CollectionPage",
    name: "All HTML tags", url: `${BASE}/tags/`,
    description: `Reference pages for all ${tags.length} living HTML elements.`,
    dateModified: lastmod.get(`${BASE}/tags/`) ?? LAST_VERIFIED,
  };
  return `${pageHead("All HTML tags, by family · HTML Tags",
    `Reference pages for all ${tags.length} living HTML elements — when to use each, when not to, attributes, live examples, and links to MDN and the spec.`,
    `${BASE}/tags/`, "../styles/tag.css", jsonld)}
<body>
  <a href="#main">Skip to main content</a>
  <header>
    <p><a href="../">html-tags.com</a></p>
${TOGGLE}
${primaryNav("../", "tags")}
    <nav aria-label="Breadcrumb">
      <ol>
        <li><a href="../">Home</a></li>
        <li><a href="" aria-current="page">Tags</a></li>
      </ol>
    </nav>
  </header>
  <main id="main">
    <article>
      <header>
        <hgroup>
          <h1>All HTML tags</h1>
          <p>${tags.length} living elements, grouped by family — every page tells you
          when to use it, when not to, and shows it working.</p>
        </hgroup>
      </header>
${gridMarkup(tags, "", 2)}
      <p>Looking for <code>&lt;center&gt;</code>, <code>&lt;font&gt;</code>,
      <code>&lt;marquee&gt;</code>, or <code>&lt;fencedframe&gt;</code> (retired in
      2026)? They are deprecated and deliberately absent —
      see <a href="https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements#obsolete_and_deprecated_elements" rel="external">MDN's obsolete elements list</a>
      for what replaced them.</p>
    </article>
  </main>
${SITE_FOOTER}
</body>
</html>
`;
}

function cheatsheetPage(tags) {
  const rows = [];
  for (const cat of CATEGORY_ORDER) {
    rows.push(`      <section>\n        <h2>${esc(cat)}</h2>\n        <dl>`);
    for (const t of tags.filter((x) => x.category === cat)) {
      rows.push(`          <dt><a href="tags/${t.slug}">`
        + `<code>&lt;${esc(t.display)}&gt;</code></a></dt>`);
      rows.push(`          <dd>${esc(t.summary)}</dd>`);
    }
    rows.push("        </dl>\n      </section>");
  }
  return `${pageHead("HTML tags cheat sheet — every element on one page · HTML Tags",
    `A printable one-page reference: all ${tags.length} living HTML elements with a one-line summary of what each is for.`,
    `${BASE}/cheatsheet`, "styles/cheatsheet.css")}
<body>
  <a href="#main">Skip to main content</a>
  <header>
    <p><a href="./">html-tags.com</a></p>
${TOGGLE}
${primaryNav("", "cheatsheet")}
    <nav aria-label="Breadcrumb">
      <ol>
        <li><a href="./">Home</a></li>
        <li><a href="" aria-current="page">Cheat sheet</a></li>
      </ol>
    </nav>
  </header>
  <main id="main">
    <article>
      <header>
        <hgroup>
          <h1>The HTML cheat sheet</h1>
          <p>All ${tags.length} living elements, one line each. Print it — this page
          carries its own print stylesheet.</p>
        </hgroup>
      </header>
${rows.join("\n")}
    </article>
  </main>
${SITE_FOOTER}
</body>
</html>
`;
}

function sitemap(tags, lastmod) {
  const urls = [`${BASE}/`, `${BASE}/tags/`, `${BASE}/cheatsheet`, `${BASE}/field-guide`,
    `${BASE}/examples/`];
  urls.push(...exampleFiles().map((f) => `${BASE}/examples/${f.replace(/\.html$/, "")}`));
  urls.push(...tags.map((t) => `${BASE}/tags/${t.slug}`));
  const entries = urls.map(
    (u) => `  <url><loc>${u}</loc><lastmod>${lastmod.get(u) ?? LAST_VERIFIED}</lastmod></url>`)
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${entries}
</urlset>
`;
}

function injectGrid(tags) {
  const index = join(DIST, "index.html");
  const s = readFileSync(index, "utf8");
  const start = "<!-- TAG-GRID:START -->";
  const end = "<!-- TAG-GRID:END -->";
  const i = s.indexOf(start) + start.length;
  const j = s.indexOf(end);
  if (i < start.length || j < 0) throw new Error("TAG-GRID markers missing in static/index.html");
  writeFileSync(index, `${s.slice(0, i)}\n${gridMarkup(tags, "tags/", 3)}\n        ${s.slice(j)}`);
}

function walk(dir, fn) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, fn);
    else fn(p);
  }
}

// Content-hashed cache busting: stylesheet URLs get ?v=<hash of all CSS>, so a
// CSS change is picked up immediately regardless of edge/browser cache TTLs.
function bustCssCache() {
  const cssFiles = [];
  walk(DIST, (p) => { if (p.endsWith(".css")) cssFiles.push(p); });
  const h = createHash("sha1");
  for (const f of cssFiles.sort()) h.update(readFileSync(f));
  const v = h.digest("hex").slice(0, 8);
  walk(DIST, (p) => {
    let re;
    if (p.endsWith(".html")) re = /(<link rel="stylesheet" href="[^"]+?\.css)"/g;
    else if (p.endsWith(".css")) re = /(@import url\("[^"]+?\.css)"/g;
    else return;
    const s = readFileSync(p, "utf8");
    const out = s.replace(re, `$1?v=${v}"`);
    if (out !== s) writeFileSync(p, out);
  });
  return v;
}

function main() {
  const tags = loadTags();
  const lastmod = lastmodMap(tags);
  // A clone too shallow to reach a file's last commit yields no date, and every URL
  // silently falls back to one frozen constant — the exact bug this replaced. Say so
  // in the build log rather than shipping a sitemap that claims nothing ever changes.
  const dated = [...lastmod.values()].filter(Boolean).length;
  if (dated === 0) {
    console.warn(SHALLOW
      ? `WARNING: shallow clone, and git fetch --unshallow failed — per-page dates `
        + `are unavailable and every <lastmod> fell back to ${LAST_VERIFIED}.`
      : `WARNING: no git dates resolved — every <lastmod> fell back to ${LAST_VERIFIED}. `
        + `Is git missing from the build image?`);
  }
  rmSync(DIST, { recursive: true, force: true });
  mkdirSync(join(DIST, "tags"), { recursive: true });
  cpSync(join(ROOT, "static"), DIST, { recursive: true });
  for (const t of tags) {
    writeFileSync(join(DIST, "tags", `${t.slug}.html`), tagPage(t, tags, lastmod));
  }
  writeFileSync(join(DIST, "tags", "index.html"), explorerPage(tags, lastmod));
  writeFileSync(join(DIST, "cheatsheet.html"), cheatsheetPage(tags));
  writeFileSync(join(DIST, "sitemap.xml"), sitemap(tags, lastmod));
  injectGrid(tags);
  const v = bustCssCache();
  console.log(`built ${tags.length} tag pages + explorer + cheatsheet + sitemap into dist/ `
    + `(css v=${v}, ${dated}/${lastmod.size} lastmod dates from git)`);
}

main();
