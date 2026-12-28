import templateHtml from "../index.html";
import styleCss from "../style.css";
import fontsZhCss from "../fonts-zh.css";
import scrollJs from "../scroll.js";
import themeJs from "../theme.js";
import appJs from "../app.js";
import embedJs from "../embed/v1.js";
import embedTestHtml from "../embed-test.html";
import pagesJs from "../pages.js";
import titleJs from "../title.js";
import graphJs from "../graph.js";
// d3-force and its three dependencies, served as one classic script for graph.js.
import d3DispatchJs from "../node_modules/d3-dispatch/dist/d3-dispatch.min.js";
import d3QuadtreeJs from "../node_modules/d3-quadtree/dist/d3-quadtree.min.js";
import d3TimerJs from "../node_modules/d3-timer/dist/d3-timer.min.js";
import d3ForceJs from "../node_modules/d3-force/dist/d3-force.min.js";
// Column layout for browsers without native masonry (CSS Grid Lanes); app.js loads it on demand.
import masonryJs from "../node_modules/masonry-layout/dist/masonry.pkgd.min.js";
// @ts-ignore - WebP import handled by wrangler
import ogImage from "../og.webp";
import { escapeHtml, fetchChannelPage, renderBlocks, renderRss, toLatestItem, truncate } from "./render";
import { Entry, JournalEnv, loadRelatedMap, loadSnapshot, plainText, runSync } from "./journal";
import { globalGraph, localGraph } from "./graph";
import { entryLabel, renderCalendarMain, renderEntryMain, renderIndexMain, renderNotFoundMain } from "./pages";

type Env = JournalEnv & {
  CF_VERSION_METADATA?: { id: string };
};

const PAGE_SIZE = 40; // Blocks per page
const MAX_PAGE = 1000;

// Rendered pages are fresh for FRESH_SECONDS. After that they are still served
// instantly from the edge cache while a background refresh runs, for up to STALE_SECONDS.
const FRESH_SECONDS = 300;
const STALE_SECONDS = 7 * 24 * 60 * 60;
// How long browsers may reuse HTML before asking the Worker again.
const BROWSER_HTML_MAX_AGE = 60;

const IMMUTABLE = "public, max-age=31536000, immutable";

// The embed is loaded cross-origin by https://l3on.site/journal (see README "Embed").
const CORS: Record<string, string> = {
  "access-control-allow-origin": "*",
  "access-control-expose-headers": "x-next-page, x-edge-cache",
};

// --- Static assets -----------------------------------------------------------

// Short content hash so asset URLs change whenever the file changes.
// Lets us keep long-lived immutable caching without serving stale CSS/JS.
function hashString(input: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

const D3_BUNDLE = [d3DispatchJs, d3QuadtreeJs, d3TimerJs, d3ForceJs].join("\n;\n");

const STATIC_ASSETS: Record<string, { body: string | ArrayBuffer; type: string }> = {
  "/style.css": { body: styleCss, type: "text/css; charset=utf-8" },
  "/fonts-zh.css": { body: fontsZhCss, type: "text/css; charset=utf-8" },
  "/scroll.js": { body: scrollJs, type: "application/javascript; charset=utf-8" },
  "/theme.js": { body: themeJs, type: "application/javascript; charset=utf-8" },
  "/app.js": { body: appJs, type: "application/javascript; charset=utf-8" },
  "/pages.js": { body: pagesJs, type: "application/javascript; charset=utf-8" },
  "/title.js": { body: titleJs, type: "application/javascript; charset=utf-8" },
  "/graph.js": { body: graphJs, type: "application/javascript; charset=utf-8" },
  "/d3-force.js": { body: D3_BUNDLE, type: "application/javascript; charset=utf-8" },
  "/masonry.js": { body: masonryJs, type: "application/javascript; charset=utf-8" },
  "/og.webp": { body: ogImage as unknown as ArrayBuffer, type: "image/webp" },
};

const ASSET_VERSIONS: Record<string, string> = {
  "/style.css": hashString(styleCss),
  "/fonts-zh.css": hashString(fontsZhCss),
  "/scroll.js": hashString(scrollJs),
  "/theme.js": hashString(themeJs),
  "/app.js": hashString(appJs),
  "/pages.js": hashString(pagesJs),
  "/title.js": hashString(titleJs),
  "/graph.js": hashString(graphJs),
  "/d3-force.js": hashString(D3_BUNDLE),
  "/masonry.js": hashString(masonryJs),
};

const TEMPLATE = templateHtml.replace(
  /(href|src|content|s\.src) ?= ?"(\/(?:style\.css|fonts-zh\.css|scroll\.js|theme\.js|title\.js|app\.js|masonry\.js))"/g,
  (_m: string, attr: string, path: string) => `${attr}="${path}?v=${ASSET_VERSIONS[path]}"`
);

// /embed/v1.js is referenced without a version, so browsers revalidate it (ETag) after an hour.
// Requests carrying the current ?v=<hash> may be cached forever.
const EMBED_VERSION = hashString(embedJs);
const EMBED_ETAG = `"${EMBED_VERSION}"`;

function serveEmbed(request: Request, url: URL): Response {
  const headers: Record<string, string> = {
    ...CORS,
    "content-type": "application/javascript; charset=utf-8",
    "cache-control":
      url.searchParams.get("v") === EMBED_VERSION
        ? IMMUTABLE
        : "public, max-age=3600, stale-while-revalidate=86400",
    etag: EMBED_ETAG,
  };
  if (request.headers.get("if-none-match") === EMBED_ETAG) {
    return new Response(null, { status: 304, headers });
  }
  return new Response(embedJs, { headers });
}

function isLocalhost(url: URL): boolean {
  return url.hostname === "localhost" || url.hostname === "127.0.0.1";
}

// --- Edge cache --------------------------------------------------------------

type Rendered = { body: string; headers: Record<string, string> };

const refreshing = new Set<string>();

function cacheKey(origin: string, env: Env, path: string): Request {
  // Version the key per deployment so a deploy never serves HTML rendered by old code.
  const version = env.CF_VERSION_METADATA?.id || hashString(TEMPLATE);
  return new Request(`${origin}/__cache/${version}${path}`);
}

async function storeInCache(key: Request, rendered: Rendered): Promise<void> {
  const response = new Response(rendered.body, {
    headers: {
      ...rendered.headers,
      "cache-control": `public, max-age=${STALE_SECONDS}`,
      "x-rendered-at": String(Date.now()),
    },
  });
  await caches.default.put(key, response);
}

function toClientResponse(
  body: BodyInit | null,
  headers: Headers | Record<string, string>,
  cacheStatus: string,
  extra?: Record<string, string>
) {
  const out = new Headers(headers);
  for (const [name, value] of Object.entries(extra || {})) out.set(name, value);
  out.delete("x-rendered-at");
  out.set("cache-control", `public, max-age=${BROWSER_HTML_MAX_AGE}`);
  out.set("x-edge-cache", cacheStatus);
  return new Response(body, { headers: out });
}

/**
 * Serve from the edge cache with stale-while-revalidate semantics.
 * `render` throws when Are.na is unavailable; in that case a stale copy is still served.
 */
async function serveCached(
  request: Request,
  env: Env,
  ctx: ExecutionContext,
  path: string,
  render: () => Promise<Rendered>,
  extraHeaders?: Record<string, string>
): Promise<Response> {
  const key = cacheKey(new URL(request.url).origin, env, path);
  const cached = await caches.default.match(key);

  if (cached) {
    const age = (Date.now() - Number(cached.headers.get("x-rendered-at") || 0)) / 1000;
    const stale = age > FRESH_SECONDS;

    if (stale && !refreshing.has(key.url)) {
      refreshing.add(key.url);
      ctx.waitUntil(
        render()
          .then((fresh) => storeInCache(key, fresh))
          .catch((error) => console.error("Background refresh failed", path, error))
          .finally(() => refreshing.delete(key.url))
      );
    }

    return toClientResponse(cached.body, cached.headers, stale ? "STALE" : "HIT", extraHeaders);
  }

  const fresh = await render();
  ctx.waitUntil(storeInCache(key, fresh));
  return toClientResponse(fresh.body, fresh.headers, "MISS", extraHeaders);
}

// --- Pages -------------------------------------------------------------------

function channelUrl(slug: string): string {
  return `https://www.are.na/channel/${encodeURIComponent(slug)}`;
}

function nextPageOf(page: { currentPage: number; hasMorePages: boolean }): string {
  return page.hasMorePages ? String(page.currentPage + 1) : "";
}

function fillTemplate(blocksHtml: string, nextPage: string): string {
  return withFooter(TEMPLATE, footer("all"))
    .replace("__NEXT_PAGE__", nextPage)
    .replace("__BLOCKS__", () => blocksHtml);
}

// /all: the original feed (cards, filter, columns, infinite scroll over /page/:n).
async function renderAll(slug: string): Promise<Rendered> {
  const page = await fetchChannelPage(slug, 1, PAGE_SIZE);
  return {
    body: fillTemplate(renderBlocks(page.blocks), nextPageOf(page)),
    headers: { "content-type": "text/html; charset=utf-8" },
  };
}

// --- Standalone pages (index, entry, calendar) ---------------------------------
// They reuse index.html's head, header bar, footer bar and About window.

const FOOTER_RE = /<footer id="footer-bar"[^>]*>([\s\S]*?)<\/footer>/;
const FOOTER_INNER = (TEMPLATE.match(FOOTER_RE) || ["", ""])[1];
// Settings holds Theme everywhere; Layout and Filter only on /all (they only act on the feed).
const SETTINGS_DROPDOWN_ALL = FOOTER_INNER.trim();
const SETTINGS_DROPDOWN = SETTINGS_DROPDOWN_ALL.replace(/\s*<!-- all-only[\s\S]*?<!-- \/all-only -->/, "");

type NavPage = "index" | "all" | "calendar" | "entry" | "none";

const NAV: [NavPage, string, string][] = [
  ["index", "/", "Index"],
  ["all", "/all", "All"],
  ["calendar", "/calendar", "Calendar"],
  ["none", "/random", "Random"],
];

function footerLink(href: string, label: string, current = false, extra = ""): string {
  return current
    ? `<a class="footer-link current" href="${href}" aria-current="page"${extra}>${label}</a>`
    : `<a class="footer-link" href="${href}"${extra}>${label}</a>`;
}

function footer(current: NavPage, left = "", right = ""): string {
  const links = NAV.map(([page, href, label]) => footerLink(href, label, page === current)).join("");
  return (
    `<footer id="footer-bar" class="lok-bar-fixed lok-bar-foot">` +
    `<div class="footer-group">${links}${left}</div>` +
    `<div class="footer-group">${right}${current === "all" ? SETTINGS_DROPDOWN_ALL : SETTINGS_DROPDOWN}</div>` +
    `</footer>`
  );
}

function withFooter(html: string, footerHtml: string): string {
  return html.replace(FOOTER_RE, () => footerHtml);
}

// The feed's script (and the Masonry.js URL it reads) is only for /all.
const PAGE_SCRIPTS_RE = /\s*<meta name="masonry-src"[^>]*>|\s*<script defer src="\/app\.js[^"]*"><\/script>/g;

function setMeta(html: string, property: string, value: string): string {
  return html.replace(
    new RegExp(`(<meta property="${property}" content=")[^"]*(")`),
    (_m, a: string, b: string) => `${a}${escapeHtml(value)}${b}`
  );
}

const GRAPH_SCRIPTS = ["/d3-force.js", "/graph.js"];

// Scripts pages.js loads later (when a graph nears the screen), listed for it in a <meta>.
function lazyScriptsMeta(srcs: string[]): string {
  return `    <meta name="lazy-scripts" content="${srcs.map((src) => `${src}?v=${ASSET_VERSIONS[src]}`).join(" ")}" />`;
}

function pageShell(o: { title?: string; description?: string; main: string; footer: string; head?: string; lazyScripts?: string[] }): string {
  const head = [o.head, o.lazyScripts?.length ? lazyScriptsMeta(o.lazyScripts) : ""].filter(Boolean).join("\n");
  let html = withFooter(TEMPLATE, o.footer)
    .replace(/<main id="content-area"[\s\S]*?<\/main>/, () => `<main id="content-area" class="page"><div class="page-inner">${o.main}</div></main>`)
    .replace(PAGE_SCRIPTS_RE, "")
    .replace("</body>", () => `    <script defer src="/pages.js?v=${ASSET_VERSIONS["/pages.js"]}"></script>\n    </body>`);
  if (o.title) {
    const full = `${o.title} - ${FEED_TITLE}`;
    html = html.replace(/<title>[^<]*<\/title>/, () => `<title>${escapeHtml(full)}</title>`);
    html = setMeta(html, "og:title", full);
    html = setMeta(html, "og:type", "article");
  }
  if (o.description) html = setMeta(html, "og:description", o.description);
  if (head) html = html.replace("</head>", () => `${head}\n    </head>`);
  return html;
}

const HTML_HEADERS = { "content-type": "text/html; charset=utf-8" };

// Old links point at /#<block id> (RSS items, shared feed links): send them to the entry page.
const HASH_REDIRECT = `<script>if (/^#\\d+$/.test(location.hash)) location.replace("/entry/" + location.hash.slice(1));</script>`;

async function renderIndex(env: Env): Promise<Rendered> {
  const snapshot = await loadSnapshot(env);
  return {
    body: pageShell({ main: renderIndexMain(snapshot), footer: footer("index"), head: HASH_REDIRECT }),
    headers: HTML_HEADERS,
  };
}

async function renderCalendar(env: Env): Promise<Rendered> {
  const [snapshot, relatedMap] = await Promise.all([loadSnapshot(env), loadRelatedMap(env).catch(() => ({}))]);
  const graph = globalGraph(snapshot.entries, relatedMap, entryLabel);
  return {
    body: pageShell({
      title: "Calendar",
      main: renderCalendarMain(snapshot, Date.now(), graph),
      footer: footer("calendar"),
      lazyScripts: graph ? GRAPH_SCRIPTS : [],
    }),
    headers: HTML_HEADERS,
  };
}

class NotFound extends Error {}

async function renderEntry(env: Env, id: string): Promise<Rendered> {
  const [snapshot, relatedMap] = await Promise.all([loadSnapshot(env), loadRelatedMap(env).catch(() => ({}))]);
  const at = snapshot.entries.findIndex((e) => e.id === id);
  if (at < 0) throw new NotFound(id);
  const entry = snapshot.entries[at];
  const byId = new Map(snapshot.entries.map((e) => [e.id, e]));
  const related = (relatedMap[id] || []).map(([rid]) => byId.get(rid)).filter((e): e is Entry => !!e);
  const graph = related.length ? localGraph(entry, relatedMap, byId, entryLabel) : "";

  // Entries are newest first: "Prev" is the older one, "Next" the newer one.
  const older = snapshot.entries[at + 1];
  const newer = snapshot.entries[at - 1];
  const step = (target: Entry | undefined, label: string, rel: string) =>
    target
      ? footerLink(`/entry/${encodeURIComponent(target.id)}`, label, false, ` rel="${rel}" aria-label="${rel === "prev" ? "Prev" : "Next"}"`)
      : `<span class="footer-link disabled" aria-disabled="true">${label}</span>`;

  return {
    body: pageShell({
      title: entryLabel(entry),
      description: truncate(plainText(entry), 120),
      main: renderEntryMain(entry, related, older, newer, graph),
      lazyScripts: graph ? GRAPH_SCRIPTS : [],
      footer: footer("entry", "", step(older, `←<span class="nav-word"> Prev</span>`, "prev") + step(newer, `<span class="nav-word">Next </span>→`, "next")),
    }),
    headers: HTML_HEADERS,
  };
}

// Whole pages served from the edge cache under their own path.
const PAGES: Record<string, (env: Env) => Promise<Rendered>> = {
  "/": renderIndex,
  "/all": (env) => renderAll(env.CHANNEL_SLUG),
  "/calendar": renderCalendar,
};

function notFoundPage(): Response {
  return new Response(pageShell({ title: "Not found", main: renderNotFoundMain(), footer: footer("none") }), {
    status: 404,
    headers: { ...HTML_HEADERS, "cache-control": "no-store" },
  });
}

async function renderFragment(slug: string, pageNumber: number): Promise<Rendered> {
  const page = await fetchChannelPage(slug, pageNumber, PAGE_SIZE);
  return {
    body: renderBlocks(page.blocks),
    headers: {
      "content-type": "text/html; charset=utf-8",
      "x-next-page": nextPageOf(page),
    },
  };
}

// The feed title/description follow the page's Open Graph tags in index.html.
function metaContent(property: string, fallback: string): string {
  const match = templateHtml.match(new RegExp(`<meta property="${property}" content="([^"]*)"`));
  return match ? match[1] : fallback;
}
const FEED_TITLE = metaContent("og:title", "Journal");
const FEED_DESCRIPTION = metaContent("og:description", "");

async function renderFeed(slug: string, origin: string): Promise<Rendered> {
  const page = await fetchChannelPage(slug, 1, PAGE_SIZE);
  return {
    body: renderRss(page.blocks, {
      title: FEED_TITLE,
      description: FEED_DESCRIPTION,
      siteUrl: `${origin}/`,
      feedUrl: `${origin}/rss`,
    }),
    headers: { "content-type": "application/rss+xml; charset=utf-8" },
  };
}

// /latest.json?n=5 — newest blocks by creation time, for the l3on.site homepage.
const LATEST_DEFAULT = 5;
const LATEST_MAX = 20;

async function renderLatest(slug: string, n: number): Promise<Rendered> {
  // Ask for a few extra in case some blocks are kinds the page doesn't show.
  const page = await fetchChannelPage(slug, 1, n + 5, "created_at_desc");
  const body = JSON.stringify({ total: page.totalCount, items: page.blocks.slice(0, n).map(toLatestItem) });
  return { body, headers: { "content-type": "application/json; charset=utf-8" } };
}

function homeErrorResponse(slug: string): Response {
  const message =
    `<div class="initial-error">Couldn't load the journal right now.<br><br>` +
    `<a href="${escapeHtml(channelUrl(slug))}" target="_blank" rel="noopener">Visit the original channel on Are.na →</a></div>`;
  return new Response(fillTemplate(message, ""), {
    status: 502,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
  });
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const slug = env.CHANNEL_SLUG;

    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response("Method not allowed", { status: 405, headers: { allow: "GET, HEAD" } });
    }

    const asset = STATIC_ASSETS[url.pathname];
    if (asset) {
      return new Response(asset.body, {
        headers: { "content-type": asset.type, "cache-control": IMMUTABLE },
      });
    }

    if (url.pathname === "/embed/v1.js" || url.pathname === "/embed.js") {
      return serveEmbed(request, url); // /embed.js: legacy alias kept for older host pages
    }

    // Local test page that mimics l3on.site/journal; never served in production.
    if (url.pathname === "/embed-test" && isLocalhost(url)) {
      return new Response(embedTestHtml, {
        headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
      });
    }

    const page = PAGES[url.pathname];
    if (page) {
      try {
        return await serveCached(request, env, ctx, url.pathname, () => page(env));
      } catch (error) {
        console.error("Failed to render", url.pathname, error);
        return homeErrorResponse(slug);
      }
    }

    const entryMatch = url.pathname.match(/^\/entry\/(\d{1,12})\/?$/);
    if (entryMatch) {
      const id = entryMatch[1];
      try {
        return await serveCached(request, env, ctx, `/entry/${id}`, () => renderEntry(env, id));
      } catch (error) {
        if (error instanceof NotFound) return notFoundPage();
        console.error("Failed to render entry", id, error);
        return homeErrorResponse(slug);
      }
    }

    if (url.pathname === "/random") {
      try {
        const { entries } = await loadSnapshot(env);
        const pick = entries[Math.floor(Math.random() * entries.length)];
        return new Response(null, {
          status: 302,
          headers: { location: pick ? `/entry/${pick.id}` : "/", "cache-control": "no-store" },
        });
      } catch (error) {
        console.error("Failed to pick a random entry", error);
        return Response.redirect(new URL("/", url).toString(), 302);
      }
    }

    if (url.pathname === "/rss" || url.pathname === "/rss.xml" || url.pathname === "/feed") {
      try {
        return await serveCached(request, env, ctx, "/rss", () => renderFeed(slug, url.origin), CORS);
      } catch (error) {
        console.error("Failed to render RSS", error);
        return new Response("Upstream error", { status: 502, headers: { "cache-control": "no-store" } });
      }
    }

    if (url.pathname === "/latest.json") {
      const raw = url.searchParams.get("n");
      const parsed = raw === null ? LATEST_DEFAULT : Number(raw);
      const n = Number.isInteger(parsed) ? Math.min(Math.max(parsed, 1), LATEST_MAX) : LATEST_DEFAULT;
      try {
        return await serveCached(request, env, ctx, `/latest.json?n=${n}`, () => renderLatest(slug, n), CORS);
      } catch (error) {
        console.error("Failed to render latest", error);
        return new Response(JSON.stringify({ error: "upstream" }), {
          status: 502,
          headers: { ...CORS, "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
        });
      }
    }

    const pageMatch = url.pathname.match(/^\/page\/(\d{1,4})$/);
    if (pageMatch) {
      const pageNumber = Number(pageMatch[1]);
      if (pageNumber < 1 || pageNumber > MAX_PAGE) {
        return new Response("Not found", { status: 404, headers: CORS });
      }
      try {
        return await serveCached(
          request,
          env,
          ctx,
          `/page/${pageNumber}`,
          () => renderFragment(slug, pageNumber),
          CORS
        );
      } catch (error) {
        console.error("Failed to render page", pageNumber, error);
        return new Response("Upstream error", { status: 502, headers: { ...CORS, "cache-control": "no-store" } });
      }
    }

    return notFoundPage();
  },

  // Cron: keep the KV snapshot in sync and embed a few entries per run (see src/journal.ts).
  async scheduled(_event: unknown, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(
      runSync(env)
        .then((result) => console.log("sync:", result))
        .catch((error) => console.error("sync failed", error))
    );
  },
};
