import templateHtml from "../index.html";
import styleCss from "../style.css";
import themeJs from "../theme.js";
import appJs from "../app.js";
import embedJs from "../embed/v1.js";
import embedTestHtml from "../embed-test.html";
// @ts-ignore - WebP import handled by wrangler
import ogImage from "../og.webp";
import { escapeHtml, fetchChannelPage, renderBlocks, renderRss, toLatestItem } from "./render";

type Env = {
  CHANNEL_SLUG: string;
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

const STATIC_ASSETS: Record<string, { body: string | ArrayBuffer; type: string }> = {
  "/style.css": { body: styleCss, type: "text/css; charset=utf-8" },
  "/theme.js": { body: themeJs, type: "application/javascript; charset=utf-8" },
  "/app.js": { body: appJs, type: "application/javascript; charset=utf-8" },
  "/og.webp": { body: ogImage as unknown as ArrayBuffer, type: "image/webp" },
};

const ASSET_VERSIONS: Record<string, string> = {
  "/style.css": hashString(styleCss),
  "/theme.js": hashString(themeJs),
  "/app.js": hashString(appJs),
};

const TEMPLATE = templateHtml.replace(
  /(href|src)="(\/(?:style\.css|theme\.js|app\.js))"/g,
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
  return TEMPLATE.replace("__NEXT_PAGE__", nextPage).replace("__BLOCKS__", () => blocksHtml);
}

async function renderHome(slug: string): Promise<Rendered> {
  const page = await fetchChannelPage(slug, 1, PAGE_SIZE);
  return {
    body: fillTemplate(renderBlocks(page.blocks), nextPageOf(page)),
    headers: { "content-type": "text/html; charset=utf-8" },
  };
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

    if (url.pathname === "/") {
      try {
        return await serveCached(request, env, ctx, "/", () => renderHome(slug));
      } catch (error) {
        console.error("Failed to render home", error);
        return homeErrorResponse(slug);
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

    return new Response("Not found", { status: 404 });
  },
};
