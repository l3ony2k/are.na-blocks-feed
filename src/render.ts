// Server-side normalization + rendering of Are.na blocks.
// Ported from the old client-side app.js so the Worker can return ready-made HTML.

export const ARENA_API_BASE = "https://api.are.na/v3";
export const ALLOWED_KINDS = new Set(["text", "image", "link", "attachment", "embed"]);

type Raw = Record<string, any> | null | undefined;

export type ImageVersions = {
  altText: string;
  thumb: string;
  display: string;
  width: number;
  height: number;
};

export type Block = {
  id: string;
  kind: string;
  title: string;
  createdAt: string;
  connectedAt: string; // when it was added to the channel
  descriptionHtml: string;
  descriptionPlain: string;
  textHtml: string;
  textPlain: string;
  sourceUrl: string;
  position: number;
  imageVersions: ImageVersions | null;
  previewImage: ImageVersions | null;
  primaryUrl: string;
  embedHtml: string;
  attachmentFilename: string;
  attachmentExtension: string;
};

export type ChannelPage = {
  blocks: Block[];
  currentPage: number;
  totalPages: number;
  totalCount: number;
  hasMorePages: boolean;
};

export type ChannelSort = "position_desc" | "created_at_desc";

const str = (value: unknown): string => (typeof value === "string" ? value : "");

export function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function richText(value: unknown): { html: string; plain: string } {
  if (!value) return { html: "", plain: "" };
  if (typeof value === "string") return { html: "", plain: value };
  const v = value as Record<string, unknown>;
  return { html: str(v.html), plain: str(v.plain) };
}

function imageVersions(image: Raw): ImageVersions | null {
  if (!image) return null;
  return {
    altText: str(image.alt_text),
    thumb: image.small?.src || image.square?.src || image.src || "",
    display: image.medium?.src || image.large?.src || image.src || "",
    width: typeof image.width === "number" ? image.width : 0,
    height: typeof image.height === "number" ? image.height : 0,
  };
}

export function normalizeBlock(raw: Raw): Block {
  const content = richText(raw?.content);
  const description = richText(raw?.description);
  const image = imageVersions(raw?.image);
  const attachment = raw?.attachment as Raw;
  const embed = raw?.embed as Raw;
  const attachmentImage = imageVersions(attachment?.image);
  const embedImage = imageVersions(embed?.image);

  return {
    id: raw?.id != null ? String(raw.id) : "",
    kind: str(raw?.type).toLowerCase(),
    title: str(raw?.title),
    createdAt: str(raw?.created_at),
    connectedAt: str(raw?.connection?.connected_at) || str(raw?.created_at),
    descriptionHtml: description.html,
    descriptionPlain: description.plain,
    textHtml: content.html,
    textPlain: content.plain,
    sourceUrl: str(raw?.source?.url),
    position: typeof raw?.connection?.position === "number" ? raw.connection.position : 0,
    imageVersions: image,
    previewImage: image || attachmentImage || embedImage,
    primaryUrl: str(attachment?.url) || str(embed?.source_url) || str(embed?.url) || str(raw?.source?.url),
    embedHtml: str(embed?.html),
    attachmentFilename: str(attachment?.filename),
    attachmentExtension: str(attachment?.file_extension),
  };
}

export async function fetchChannelPage(
  slug: string,
  page: number,
  perPage: number,
  sort: ChannelSort = "position_desc"
): Promise<ChannelPage> {
  const params = new URLSearchParams({ per: String(perPage), page: String(page), sort });
  const url = `${ARENA_API_BASE}/channels/${encodeURIComponent(slug)}/contents?${params}`;
  const response = await fetch(url, { headers: { Accept: "application/json" } });

  if (!response.ok) {
    throw new Error(`Are.na responded ${response.status}`);
  }

  const payload = (await response.json()) as { data?: Raw[]; meta?: Raw };
  const meta = payload.meta;

  const blocks = (payload.data || [])
    .map(normalizeBlock)
    .filter((block) => block.id && ALLOWED_KINDS.has(block.kind));
  // position_desc: keep the channel's manual order (pinned first). Other sorts keep the API order.
  if (sort === "position_desc") blocks.sort((a, b) => b.position - a.position);

  const currentPage = typeof meta?.current_page === "number" ? meta.current_page : page;
  const totalPages = typeof meta?.total_pages === "number" ? meta.total_pages : currentPage;

  return {
    blocks,
    currentPage,
    totalPages,
    totalCount: typeof meta?.total_count === "number" ? meta.total_count : 0,
    hasMorePages: meta?.has_more_pages != null ? !!meta.has_more_pages : currentPage < totalPages,
  };
}

// UTC fallback; the browser rewrites it to the visitor's local time.
function formatDateUtc(date: Date): string {
  if (Number.isNaN(date.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return (
    `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}` +
    ` @ ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}`
  );
}

function altText(block: Block): string {
  return escapeHtml(
    block.imageVersions?.altText || block.descriptionPlain || block.textPlain || block.title || `Are.na block ${block.id}`
  );
}

// With known dimensions the browser reserves space, so lazy loading doesn't collapse the
// layout (which would make the pagination sentinel fire early and pull in extra pages).
function imageTag(src: string, alt: string, image: ImageVersions, extra = ""): string {
  const sized = image.width > 0 && image.height > 0;
  const attrs = sized ? ` width="${image.width}" height="${image.height}" loading="lazy"` : "";
  return `<img src="${escapeHtml(src)}" alt="${alt}"${attrs} decoding="async"${extra}/>`;
}

function externalLink(href: string, label: string, className = ""): string {
  const cls = className ? ` class="${className}"` : "";
  return `<a href="${escapeHtml(href)}" target="_blank" rel="noopener"${cls}>${escapeHtml(label)}</a>`;
}

function renderPlainText(text: string): string {
  return `<p>${escapeHtml(text).replace(/\n/g, "<br>")}</p>`;
}

export function renderContent(block: Block): string {
  const preview = block.previewImage;
  const display = preview?.display;

  switch (block.kind) {
    case "text":
      // Are.na returns sanitized HTML for text blocks.
      return block.textHtml || renderPlainText(block.textPlain);

    case "image":
      return preview && display ? imageTag(display, altText(block), preview) : "";

    case "embed":
      if (block.embedHtml) return `<div class="embed-container">${block.embedHtml}</div>`;
      if (preview && display) return imageTag(display, altText(block), preview);
      if (block.primaryUrl) return `<p>${externalLink(block.primaryUrl, "Open embed")}</p>`;
      return "";

    case "attachment": {
      if (preview && display) return imageTag(display, altText(block), preview);
      if (!block.primaryUrl) return "";
      const label =
        block.attachmentFilename ||
        (block.attachmentExtension ? `Open .${block.attachmentExtension}` : "Open attachment");
      return `<p>${externalLink(block.primaryUrl, label)}</p>`;
    }

    case "link": {
      const thumb = preview?.thumb
        ? imageTag(preview.thumb, escapeHtml(block.title), preview, ' class="link-thumb"')
        : "";
      const desc = block.descriptionHtml ? `<div class="link-description">${block.descriptionHtml}</div>` : "";
      const button = block.sourceUrl ? externalLink(block.sourceUrl, "Go to original", "link-button") : "";
      return `<div class="link-container">${thumb}<div class="link-main">${desc}${button}</div></div>`;
    }

    default:
      return "";
  }
}

function renderTitle(block: Block): string {
  const title = block.title.trim();
  if (!title) return "";

  const titleHtml = escapeHtml(title);
  if (!block.descriptionHtml.trim()) {
    return `<div class="thought-title">${titleHtml}</div>`;
  }

  const tooltipId = `tooltip-${escapeHtml(block.id)}`;
  return (
    `<div class="thought-title" data-tooltip-id="${tooltipId}">${titleHtml}</div>` +
    `<div class="tooltip-content" id="${tooltipId}" style="display: none;">${block.descriptionHtml}</div>`
  );
}

export function renderBlock(block: Block): string {
  const id = escapeHtml(block.id);
  return (
    `<section class="thought-container" id="${id}" data-type="${escapeHtml(block.kind)}">` +
    `<div class="thought-header">` +
    `<div class="thought-date"><a href="#${id}"><time datetime="${escapeHtml(block.createdAt)}">` +
    `${formatDateUtc(new Date(block.createdAt))}</time></a></div>` +
    renderTitle(block) +
    `</div>` +
    `<div class="thought-content">${renderContent(block)}</div>` +
    `</section>`
  );
}

export function renderBlocks(blocks: Block[]): string {
  return blocks.map(renderBlock).join("\n");
}

// --- RSS ---------------------------------------------------------------------

export type FeedInfo = {
  title: string;
  description: string;
  siteUrl: string; // e.g. https://thoughts.example.com/
  feedUrl: string; // e.g. https://thoughts.example.com/rss
};

export function arenaBlockUrl(id: string): string {
  return `https://www.are.na/block/${encodeURIComponent(id)}`;
}

function isoDayUtc(date: Date): string {
  return Number.isNaN(date.getTime()) ? "" : date.toISOString().slice(0, 10);
}

function rssItemTitle(block: Block): string {
  const title = block.title.trim();
  if (title) return title;
  const day = isoDayUtc(new Date(block.createdAt));
  return day ? `untitled journal ${day}` : "untitled journal";
}

function renderRssItem(block: Block, info: FeedInfo): string {
  const pageUrl = `${info.siteUrl}#${encodeURIComponent(block.id)}`;
  const arenaUrl = arenaBlockUrl(block.id);
  const created = new Date(block.createdAt);
  const pubDate = Number.isNaN(created.getTime()) ? "" : `<pubDate>${created.toUTCString()}</pubDate>`;
  const body =
    renderContent(block) +
    `<p><a href="${escapeHtml(pageUrl)}">View on the journal</a> · ` +
    `<a href="${escapeHtml(arenaUrl)}">View on Are.na</a></p>`;

  return (
    `<item>` +
    `<title>${escapeHtml(rssItemTitle(block))}</title>` +
    `<link>${escapeHtml(pageUrl)}</link>` +
    `<atom:link rel="related" href="${escapeHtml(arenaUrl)}"/>` +
    `<guid isPermaLink="false">arena-block-${escapeHtml(block.id)}</guid>` +
    pubDate +
    `<description>${escapeHtml(body)}</description>` +
    `</item>`
  );
}

export function renderRss(blocks: Block[], info: FeedInfo): string {
  const newest = blocks
    .map((b) => new Date(b.createdAt))
    .filter((d) => !Number.isNaN(d.getTime()))
    .sort((a, b) => b.getTime() - a.getTime())[0];

  return (
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">` +
    `<channel>` +
    `<title>${escapeHtml(info.title)}</title>` +
    `<link>${escapeHtml(info.siteUrl)}</link>` +
    `<description>${escapeHtml(info.description)}</description>` +
    `<atom:link href="${escapeHtml(info.feedUrl)}" rel="self" type="application/rss+xml"/>` +
    (newest ? `<lastBuildDate>${newest.toUTCString()}</lastBuildDate>` : "") +
    blocks.map((block) => renderRssItem(block, info)).join("") +
    `</channel>` +
    `</rss>\n`
  );
}

// --- Latest (JSON for the l3on.site homepage) --------------------------------

export type LatestItem = {
  id: string;
  datetime: string;
  type: string;
  title: string;
  description: string;
  text: string;
  thumb: string | null;
};

const LATEST_TEXT_LENGTH = 120;

function decodeEntities(value: string): string {
  const named: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
  return value.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, code: string) => {
    if (code[0] === "#") {
      const n = code[1] === "x" || code[1] === "X" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(n) ? String.fromCodePoint(n) : match;
    }
    return named[code.toLowerCase()] ?? match;
  });
}

// Plain text from Are.na's rendered HTML (its "plain" fields are Markdown source).
export function toPlainText(html: string, fallback: string): string {
  const source = html
    ? decodeEntities(html.replace(/<br\s*\/?>/gi, " ").replace(/<\/(p|li|blockquote|h\d)>/gi, " ").replace(/<[^>]*>/g, ""))
    : fallback;
  return source.replace(/\s+/g, " ").trim();
}

export function truncate(text: string, max: number): string {
  const chars = Array.from(text);
  return chars.length > max ? `${chars.slice(0, max).join("").trimEnd()}…` : text;
}

// "2026-11-27 地下铁" → "地下铁", "260701 失去兴趣" → "失去兴趣", "2026-02-02" → "".
export function stripLeadingDate(title: string): string {
  return title.trim().replace(/^(\d{4}-\d{1,2}-\d{1,2}|\d{8}|\d{6})(?=\s|$)\s*/, "");
}

export function toLatestItem(block: Block): LatestItem {
  const hasThumb = block.kind === "image" || block.kind === "link";
  return {
    id: block.id,
    datetime: block.createdAt,
    type: block.kind,
    title: stripLeadingDate(block.title),
    description: toPlainText(block.descriptionHtml, block.descriptionPlain),
    text: block.kind === "text" ? truncate(toPlainText(block.textHtml, block.textPlain), LATEST_TEXT_LENGTH) : "",
    thumb: hasThumb ? block.previewImage?.thumb || null : null,
  };
}
