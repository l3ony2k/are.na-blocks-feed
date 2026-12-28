# Are.na Blocks Feed

![screenshot](screenshot.webp)

A minimalist thoughts feed that displays blocks from your Are.na channel, heavily inspired by [thoughts.page](https://thoughts.page). 

I've been looking for a Twitter alternative that feels more personal, corporate-free, and aligned with the "miniweb" ethos. For a while [thoughts.page](https://thoughts.page) was the answer, but its lack of an edit feature was a dealbreaker for me. My search eventually led me to [are.na](https://are.na), and I loved its flexibility and structure.

I created Are.na Blocks Feed to get the best of both worlds: the simple, readable display of a thoughts feed with the flexible, editable backend of Are.na. Built to be easily served from Cloudflare Workers, this app is designed as a starter template for anyone who wants to build their own personal feed. Feel free to use it, change it, and make it your own. 

## Project Structure

```
├── src/
│   ├── worker.ts     # Routes, edge cache, page shell, cron entry
│   ├── render.ts     # Are.na fetch + card/RSS/latest rendering (used by /all, /page/:n, /rss, /latest.json)
│   ├── journal.ts    # KV snapshot of the whole channel, dates, embeddings and related entries
│   ├── pages.ts      # Index, entry and calendar pages
│   ├── graph.ts      # Related-entry graphs: server-side layout (entry) and data (calendar)
│   └── types.d.ts    # TypeScript type declarations
├── index.html        # HTML template
├── style.css         # Styles with CSS custom properties
├── theme.js          # Every page: theme, Settings menu, About window
├── title.js          # Every page: the header title's "cd ~" hover
├── app.js            # /all only: infinite scroll, columns, filter, title cards, entry window
├── pages.js          # Standalone pages: calendar day picking, loads the graph scripts when near
├── graph.js          # Graph interaction (drag, zoom, hover); with d3-force, loaded on demand
├── embed/v1.js       # Embed script, logic only (/embed/v1.js, used by l3on.site/journal)
├── embed-test.html   # Local embed test page (/embed-test, localhost only)
├── scripts/smoke.mjs # Smoke test: npm run smoke [-- <base-url>]
├── cloudflare.config.ts  # Worker configuration (cf CLI): vars, KV, AI, cron
├── wrangler.config.ts    # Module rules used by the bundler (text/data imports)
└── README.md
```

## Setup

### Installation

1. Clone the repository:
2. Install dependencies:
3. Configure your Are.na channel in `cloudflare.config.ts`:

```ts
CHANNEL_SLUG: bindings.text("your-channel-slug"),
```

4. Create a KV namespace (`cf kv namespaces create`) and put its id in the `JOURNAL` binding.

### Deployment

Deploy to Cloudflare Workers:

```bash
cf deploy
```

## Configuration

### Environment Variables

- `CHANNEL_SLUG`: Your Are.na channel slug (set in `cloudflare.config.ts`)
- `JOURNAL`: KV namespace for the channel snapshot, embeddings and related entries
- `AI`: Workers AI, for `@cf/baai/bge-m3` embeddings

### Pages and sync

| Route | What it is |
|---|---|
| `/` | Index: on this day, the past year as a heatmap, every entry as one line |
| `/all` | The original card feed (filter, columns, infinite scroll over `/page/:n`) |
| `/entry/:id` | One entry, with prev/next and related entries |
| `/calendar` | One heatmap per year; pick a day to list its entries |
| `/random` | Redirects to a random entry |

`/`, `/entry/:id`, `/calendar` and `/random` read a KV snapshot of the whole channel. A cron runs every 10 minutes and does one kind of work per run, to stay inside the free plan's 10ms CPU:

- if the channel changed (its `updated_at` or number of contents), or 6 hours have passed, it re-syncs the snapshot;
- otherwise it embeds the next 6 queued entries with bge-m3 and updates every entry's top-5 related list incrementally.

An entry's date is the date in its title if it has one (`2026-11-27 …`, `260701 …`, `… 26.6.9`), otherwise the time it was added to the channel. All dates are UTC+8.

Old `/#<block id>` links (RSS items) are redirected to `/entry/<block id>` in the browser. `/page/:n`, `/latest.json`, `/rss` and `/embed/v1.js` still read Are.na directly and are unchanged.

### Are.na Setup

1. Create a channel on [Are.na](https://are.na)
2. Note your channel slug from the URL: `are.na/your-username/channel-slug`
3. Add blocks (text, images, links, attachments, embeds) to your channel
4. Make sure the channel is public — the page reads it without authentication

### Edit the HTML

- `index.html` is the main HTML file. Edit it to change the title, description, and other metadata. Currently it's hardcoded to display my title and description so you'll need to change that manually. 

### Customize the Styles

- `style.css` is the CSS file. Edit it to change the styles of the blocks.
- The look follows lok-design-system. Its colours and sizes are the `--lok-` values at the top of `style.css`, only those this page uses, with the colour sets Soft, Cold and Warm (`<html data-color>`, chosen in Settings).
- Fonts are Ioskeley Mono and IBM Plex Sans SC, cut into small files by `scripts/fonts.py` (`public/fonts`, `fonts-zh.css`, the first block of `style.css`). The Chinese files are ordered by how often the journal uses a character. Run the script again now and then: a character that is in no file shows in the system's font.
- `scroll.js` draws the scrollbars where the system's take up room (Windows, many Linux desktops). Other browsers never load it.


## How It Works

1. **Server-side fetching**: The Worker reads paginated blocks from `https://api.are.na/v3/channels/{slug}/contents`. The browser never talks to Are.na directly.
2. **Server-side rendering**: `src/render.ts` turns blocks into HTML. `/` returns the full page with the first 40 blocks; `/page/{n}` returns an HTML fragment for infinite scroll (the next page number is in the `x-next-page` header).
3. **Edge caching**: Rendered pages are stored in the Cloudflare Cache API (stale-while-revalidate): fresh for 5 minutes, then served stale while a background refresh runs. Cache keys include the deployment version, so a deploy never serves HTML from old code. Requires a custom domain (the Cache API does nothing on `*.workers.dev`). Check the `x-edge-cache` response header for `HIT` / `STALE` / `MISS`.
4. **Static Assets**: CSS and JS are served with immutable cache headers and a content hash in the URL (`/app.js?v=…`), so changes reach browsers right after a deploy. Third-party code (d3-force, Masonry.js) is served the same way from `node_modules`, and loaded only when needed: the graph scripts when a graph nears the screen, Masonry.js only for Wide/XWide in browsers without native masonry (`display: grid-lanes`)
5. **Theme**: JavaScript handles system/light/dark and the colour set, with localStorage persistence
6. **Fonts**: `public/` is sent by Cloudflare as static files, without running the Worker

## RSS

`/rss` (also `/rss.xml` and `/feed`) returns an RSS 2.0 feed of the newest 40 blocks, cached like the page. Each item links to the block on the page (`/#<id>`) and to its Are.na block page. Blocks without a title are named `untitled journal YYYY-MM-DD`. The feed title and description come from the `og:title` and `og:description` tags in `index.html`.

## Embed

> **`/embed/v1.js` and `/page/:n` (with CORS) are used by https://l3on.site/journal — do not remove.**
> `/embed.js` is kept as an alias of v1 for older host pages.

The journal can be embedded in any page. The Worker provides three things: the `/page/:n` HTML fragments (the same ones the site uses), CORS on them, and `/embed/v1.js`. The script contains logic only. It injects no `<style>` and writes no inline styles. **All styling is the host's job** (for l3on.site it lives in the Bear Blog theme). It has no dependencies and adds one global, `window.ArenaJournalEmbed`.

### Host markup

```html
<div id="arena-journal-feed" data-src="https://journal.lok.computer">
  <p><a href="https://journal.lok.computer/">在 journal.lok.computer 阅读日志 →</a></p>
</div>
<script async src="https://journal.lok.computer/embed/v1.js"></script>
```

- The container is found by `#arena-journal-feed` or `[data-arena-journal]`. Including the script twice is harmless.
- `data-src` is the journal origin. It defaults to the origin the script was loaded from.
- Whatever is inside the container is the fallback. It is hidden while the feed loads and shown again on errors and at the end of the feed. Without JavaScript it is all the visitor sees.

### Behaviour

- `/page/1` is requested immediately. A skeleton (`.ajf-skeleton`) sits in the list until it arrives.
- A request that fails or takes longer than 8 s shows an error line with a 重试 (retry) button.
- More pages load automatically when the sentinel is within 1000 px of the viewport (IntersectionObserver), or with the 加载更多 button. Loading stops at the last page (empty `x-next-page`, empty fragment or 404).
- A URL hash that matches a block id (`#30961028`, as used by the date links) loads pages until the block is found (at most 10 pages). The block gets `.ajf-target` and is scrolled into view, respecting the host's `scroll-padding-top`. On the initial load it jumps directly (`behavior: "auto"`) instead of smooth-scrolling through several pages.
- Dates are rewritten from UTC to the visitor's local time.
- Long titles with a description get a tooltip on hover, focus or tap: a native `popover="auto"`, opened with `showPopover({ source: title })`. That makes the title its implicit anchor, so host CSS positions it with anchor positioning (`position-area`). The script never sets coordinates. Hover/focus/tap open it; leaving, blur, Esc or a tap outside close it. Browsers without implicit-anchor support show it wherever the host CSS puts it (the UA default for popovers is centered).
- Shown/hidden parts use the `hidden` attribute, so the embed works (unstyled) before any host CSS applies.

### Class and attribute contract

> These names are the interface between this Worker and the host's CSS. **Before renaming or removing any of them, update the styles on https://l3on.site/journal (Bear Blog theme) at the same time.** Changing `/page/:n` markup has the same rule.

**Mount (host element, `#arena-journal-feed` / `[data-arena-journal]`)**

| Selector | Meaning |
| --- | --- |
| `.ajf` | Added once the embed has taken over the mount |
| `[data-ajf="1"]` | Mount already initialized (idempotency guard) |
| `[data-state]` | `loading` (first page) · `ready` · `more` (loading a later page) · `error` · `done` |

**Children the embed creates (in this order)**

| Selector | Meaning |
| --- | --- |
| `.ajf-list` | Holds the blocks. `aria-busy="true"` while a page is loading |
| `.ajf-skeleton` | Placeholder inside `.ajf-list` until page 1 arrives. `aria-hidden="true"` |
| `.ajf-skeleton-card` × 3 | One placeholder card. Contains `.ajf-skeleton-meta` (date line) and `.ajf-skeleton-body` (card) |
| `.ajf-status` | `role="status"`. `hidden` except in the `error` state |
| `.ajf-error` | The error message text inside `.ajf-status` |
| `.ajf-retry` | 重试 `<button>` inside `.ajf-status` |
| `.ajf-more` | 加载更多 `<button>`. `hidden` unless `ready`/`more`. Text is 加载中… and `aria-disabled="true"` while loading |
| `.ajf-sentinel` | Empty element watched by IntersectionObserver. `aria-hidden="true"`, `hidden` when done. Needs no styles |
| `.ajf-end` | 到底了。 `<p>`, shown only in the `done` state |
| `.ajf-fallback` | Wraps the host's original fallback content. Shown only in `error` and `done` |

**Block fragments from `/page/:n`** (unchanged server markup, 40 blocks per page)

| Selector | Meaning |
| --- | --- |
| `section.thought-container#<block id>` | One block. `data-type` = `text` · `image` · `link` · `attachment` · `embed` |
| `.thought-container.ajf-target` | Added by the embed to the deep-linked block. Removed once the reader clicks, presses a key or scrolls; `#<id>` then leaves the URL too. Don't style `:target`: it can't be dismissed |
| `.thought-container.ajf-target.ajf-target-out` | The last 400 ms before that, for a fade-out |
| `.thought-header` | Meta line: date + optional title |
| `.thought-date > a[href="#<id>"] > time[datetime]` | Permalink. Text is the local time after the embed runs |
| `.thought-title` | Block title (single line) |
| `.thought-title[data-tooltip-id]` | Title that has a tooltip. The embed adds `tabindex="0"` and `aria-describedby` |
| `.tooltip-content#tooltip-<id>` | Tooltip body (description HTML). The server sends `style="display: none;"`. The embed removes it and adds `role="tooltip"` and `popover="auto"`, or `hidden` in browsers without popover |
| `.thought-content` | The card |
| `.thought-content img` | Images carry `width`/`height` (no layout shift) and `loading="lazy"` |
| `.link-container` > `.link-thumb` + `.link-main` | Link block |
| `.link-main` > `.link-description` + `a.link-button` | Link description and "Go to original" |
| `.embed-container` > `iframe` | Embedded media (the journal uses a 16:9 box) |
| plain HTML | Are.na text HTML: `p`, `blockquote`, `ul`/`ol`, `hr`, `pre`, `code`, `a`, `strong` |

The response header `x-next-page` holds the next page number (empty on the last page). It is exposed to cross-origin scripts.

`embed-test.html` contains a minimal example of host CSS for all of the above.

### Caching

`/embed/v1.js` is served with `max-age=3600, stale-while-revalidate=86400` and an ETag, so a deploy reaches host pages within an hour. `/embed/v1.js?v=<hash>` with the current hash is cached as immutable. `/page/:n` uses the same edge cache as the site and adds `Access-Control-Allow-Origin: *` and `Access-Control-Expose-Headers: x-next-page, x-edge-cache`.

### Testing

```bash
npm run dev -- -- --port 8790 --ip 127.0.0.1 --test-scheduled
# curl "http://localhost:8790/__scheduled?cron=*/10+*+*+*+*" runs one sync step
# open http://localhost:8790/embed-test  (only served on localhost; mimics l3on.site/journal with example
#   host CSS, loads the embed from 127.0.0.1 so the request is cross-origin; ?feed=http://127.0.0.1:1 shows the error state)
npm run smoke -- http://localhost:8790      # or: npm run smoke -- https://journal.lok.computer
```

## Supported Block Types

- **Text**: Plain text thoughts and notes
- **Image**: Images with automatic responsive sizing
- **Attachment**: Uploaded files and file previews
- **Embed**: Embedded media content (videos, etc.)
- **Link**: External links with titles and descriptions
