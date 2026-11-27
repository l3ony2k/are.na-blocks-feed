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

## Supported Block Types

- **Text**: Plain text thoughts and notes
- **Image**: Images with automatic responsive sizing
- **Attachment**: Uploaded files and file previews
- **Embed**: Embedded media content (videos, etc.)
- **Link**: External links with titles and descriptions
