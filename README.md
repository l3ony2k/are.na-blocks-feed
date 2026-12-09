# Are.na Blocks Feed

![screenshot](screenshot.webp)

A minimalist thoughts feed that displays blocks from your Are.na channel, heavily inspired by [thoughts.page](https://thoughts.page). 

I've been looking for a Twitter alternative that feels more personal, corporate-free, and aligned with the "miniweb" ethos. For a while [thoughts.page](https://thoughts.page) was the answer, but its lack of an edit feature was a dealbreaker for me. My search eventually led me to [are.na](https://are.na), and I loved its flexibility and structure.

I created Are.na Blocks Feed to get the best of both worlds: the simple, readable display of a thoughts feed with the flexible, editable backend of Are.na. Built to be easily served from Cloudflare Workers, this app is designed as a starter template for anyone who wants to build their own personal feed. Feel free to use it, change it, and make it your own. 

## Project Structure

```
├── src/
│   ├── worker.ts     # Main Cloudflare Worker script
│   └── types.d.ts    # TypeScript type declarations
├── index.html        # HTML template
├── style.css         # Styles with CSS custom properties
├── theme.js          # Theme toggle (and other) functionality
├── embed/v1.js       # Embed script, logic only (/embed/v1.js, used by l3on.site/journal)
├── embed-test.html   # Local embed test page (/embed-test, localhost only)
├── scripts/smoke.mjs # Smoke test: npm run smoke [-- <base-url>]
├── wrangler.toml     # Cloudflare Worker configuration
└── README.md
```

## Setup

### Installation

1. Clone the repository:
2. Install dependencies:
3. Configure your Are.na channel in `wrangler.toml`:

```toml
[vars]
CHANNEL_SLUG = "your-channel-slug"
```

### Deployment

Deploy to Cloudflare Workers:

```bash
bunx wrangler deploy
```

## Configuration

### Environment Variables

- `CHANNEL_SLUG`: Your Are.na channel slug (set in `wrangler.toml`)

### Are.na Setup

1. Create a channel on [Are.na](https://are.na)
2. Note your channel slug from the URL: `are.na/your-username/channel-slug`
3. Add blocks (text, images, links, attachments, embeds) to your channel
4. Make sure the channel is public — the page reads it without authentication

### Edit the HTML

- `index.html` is the main HTML file. Edit it to change the title, description, and other metadata. Currently it's hardcoded to display my title and description so you'll need to change that manually. 

### Customize the Styles

- `style.css` is the CSS file. Edit it to change the styles of the blocks.


## How It Works

1. **Server-side fetching**: The Worker reads paginated blocks from `https://api.are.na/v3/channels/{slug}/contents`. The browser never talks to Are.na directly.
2. **Server-side rendering**: `src/render.ts` turns blocks into HTML. `/` returns the full page with the first 40 blocks; `/page/{n}` returns an HTML fragment for infinite scroll (the next page number is in the `x-next-page` header).
3. **Edge caching**: Rendered pages are stored in the Cloudflare Cache API (stale-while-revalidate): fresh for 5 minutes, then served stale while a background refresh runs. Cache keys include the deployment version, so a deploy never serves HTML from old code. Requires a custom domain (the Cache API does nothing on `*.workers.dev`). Check the `x-edge-cache` response header for `HIT` / `STALE` / `MISS`.
4. **Static Assets**: CSS and JS are served with immutable cache headers and a content hash in the URL (`/app.js?v=…`), so changes reach browsers right after a deploy
5. **Theme**: JavaScript handles system/light/dark theme switching with localStorage persistence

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
| `.thought-container.ajf-target` | Added by the embed to the deep-linked block |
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
npx wrangler dev --port 8790 --ip 127.0.0.1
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
