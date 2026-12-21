// Server-rendered pages of the standalone site: index (/), entry (/entry/:id) and calendar.
// None of this markup is used by the embed (/embed/v1.js, /page/:n) or /latest.json.

import { arenaBlockUrl, escapeHtml, renderContent, truncate } from "./render";
import { Entry, Snapshot, displayTitle, localDateTime, plainText, todayLocal } from "./journal";

const WEEKDAYS = ["星期日", "星期一", "星期二", "星期三", "星期四", "星期五", "星期六"];
const NUMERALS = ["零", "一", "两", "三", "四", "五", "六", "七", "八", "九", "十"];
const DAY_MS = 24 * 60 * 60 * 1000;

// --- Date helpers (all dates are YYYY-MM-DD strings in UTC+8) ---------------

const toMs = (date: string) => Date.parse(`${date}T00:00:00Z`);
const fromMs = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const addDays = (date: string, n: number) => fromMs(toMs(date) + n * DAY_MS);
const weekday = (date: string) => new Date(toMs(date)).getUTCDay();
const mondayOf = (date: string) => addDays(date, -((weekday(date) + 6) % 7));

export function weekdayName(date: string): string {
  return WEEKDAYS[weekday(date)];
}

function yearsAgoLabel(years: number): string {
  return years <= 10 ? `${NUMERALS[years]}年前` : `${years} 年前`;
}

// --- Shared pieces -----------------------------------------------------------

export function entryLabel(entry: Entry): string {
  return displayTitle(entry) || truncate(plainText(entry), 24) || entry.date;
}

function excerpt(entry: Entry, max = 80): string {
  return truncate(plainText(entry), max);
}

function entryRow(entry: Entry): string {
  const title = displayTitle(entry);
  const text = excerpt(entry);
  const main = title || text || entry.kind;
  const sub = title ? text : "";
  return (
    `<li><a class="entry-row" href="/entry/${escapeHtml(entry.id)}">` +
    `<span class="row-date">${entry.date}</span>` +
    `<span class="row-main"><span class="row-title">${escapeHtml(main)}</span>` +
    (sub ? `<span class="row-excerpt">${escapeHtml(sub)}</span>` : "") +
    `</span>` +
    `<span class="row-kind">${entry.kind === "text" ? "" : escapeHtml(entry.kind)}</span>` +
    `</a></li>`
  );
}

function entryList(entries: Entry[]): string {
  return `<ol class="entry-index">${entries.map(entryRow).join("")}</ol>`;
}

function sectionHead(title: string, meta: string[] = []): string {
  const metaHtml = meta.length
    ? `<span class="section-meta">${meta.map((m) => `<span>${escapeHtml(m)}</span>`).join("")}</span>`
    : "";
  return `<div class="section-head"><h2>${escapeHtml(title)}</h2>${metaHtml}</div>`;
}

function countByDate(entries: Entry[]): Map<string, Entry[]> {
  const byDate = new Map<string, Entry[]>();
  for (const entry of entries) {
    const list = byDate.get(entry.date);
    if (list) list.push(entry);
    else byDate.set(entry.date, [entry]);
  }
  return byDate;
}

// --- Heatmap -------------------------------------------------------------------

type HeatmapOptions = {
  start: string; // first day shown (any weekday; the grid starts on its Monday)
  end: string; // last day shown
  today: string;
  firstEntry: string; // days before it are outside the journal
  byDate: Map<string, Entry[]>;
  link: (date: string) => string;
};

function level(count: number): number {
  return count >= 3 ? 3 : count;
}

function heatmap(o: HeatmapOptions): string {
  const gridStart = mondayOf(o.start);
  const weeks = Math.floor((toMs(o.end) - toMs(gridStart)) / DAY_MS / 7) + 1;

  const labels: string[] = [];
  const cells: string[] = [];
  for (let w = 0; w < weeks; w++) {
    for (let d = 0; d < 7; d++) {
      const date = addDays(gridStart, w * 7 + d);
      if (date.endsWith("-01") && date >= o.start && date <= o.end) {
        labels.push(`<span class="hm-month" style="grid-column: ${w + 1} / span 4">${Number(date.slice(5, 7))}月</span>`);
      }
      if (date < o.start || date > o.end) {
        cells.push(`<span class="hm-cell hm-none"></span>`);
        continue;
      }
      if (date > o.today || date < o.firstEntry) {
        cells.push(`<span class="hm-cell hm-out"></span>`);
        continue;
      }
      const count = o.byDate.get(date)?.length || 0;
      const today = date === o.today ? " hm-today" : "";
      const tip = count ? `${date} ${count} 篇` : date;
      cells.push(
        count
          ? `<a class="hm-cell l${level(count)}${today}" href="${o.link(date)}" data-day="${date}" title="${tip}" aria-label="${tip}"></a>`
          : `<span class="hm-cell l0${today}" title="${tip}"></span>`
      );
    }
  }

  const cols = `style="--weeks: ${weeks}"`;
  return (
    `<div class="heatmap" ${cols}>` +
    `<div class="hm-months">${labels.join("")}</div>` +
    `<div class="hm-grid">${cells.join("")}</div>` +
    `</div>`
  );
}

function yearStats(entries: Entry[]): string[] {
  const days = new Set(entries.map((e) => e.date)).size;
  return [`${entries.length} 篇`, `${days} 天`];
}

// --- On this day -------------------------------------------------------------

const ON_THIS_DAY_WINDOWS = [0, 3, 7];
const ON_THIS_DAY_MAX = 4;

function onThisDay(entries: Entry[], today: string): { entry: Entry; years: number }[] {
  const year = Number(today.slice(0, 4));
  const monthDay = today.slice(5);

  for (const window of ON_THIS_DAY_WINDOWS) {
    const found: { entry: Entry; years: number; gap: number }[] = [];
    for (const entry of entries) {
      const entryYear = Number(entry.date.slice(0, 4));
      // Compare against "today" moved into each past year (handles windows across New Year).
      for (const y of [entryYear - 1, entryYear, entryYear + 1]) {
        if (y >= year) continue;
        const anniversary = `${y}-${monthDay}`;
        if (Number.isNaN(toMs(anniversary))) continue; // Feb 29
        const gap = Math.round((toMs(entry.date) - toMs(anniversary)) / DAY_MS);
        if (Math.abs(gap) <= window) found.push({ entry, years: year - y, gap: Math.abs(gap) });
      }
    }
    if (found.length) {
      return found
        .sort((a, b) => a.gap - b.gap || a.years - b.years)
        .slice(0, ON_THIS_DAY_MAX)
        .sort((a, b) => a.years - b.years || (a.entry.date < b.entry.date ? 1 : -1));
    }
  }
  return [];
}

function onThisDaySection(entries: Entry[], today: string): string {
  const found = onThisDay(entries, today);
  if (!found.length) return "";
  const cards = found
    .map(
      ({ entry, years }) =>
        `<a class="otd-card thought-content" href="/entry/${escapeHtml(entry.id)}">` +
        `<span class="otd-meta"><span>${yearsAgoLabel(years)}</span><span>${entry.date}</span></span>` +
        `<span class="otd-title">${escapeHtml(entryLabel(entry))}</span>` +
        (displayTitle(entry) && excerpt(entry) ? `<span class="otd-excerpt">${escapeHtml(excerpt(entry, 90))}</span>` : "") +
        `</a>`
    )
    .join("");
  return `<section class="page-section">${sectionHead("那年今日")}<div class="otd-grid">${cards}</div></section>`;
}

// --- Pages -------------------------------------------------------------------

export function renderIndexMain(snapshot: Snapshot, now = Date.now()): string {
  const entries = snapshot.entries;
  const today = todayLocal(now);
  const byDate = countByDate(entries);
  const firstEntry = entries.length ? entries[entries.length - 1].date : today;

  const start = addDays(mondayOf(today), -52 * 7);
  const lastYear = entries.filter((e) => e.date >= start && e.date <= today);
  const newest = entries.reduce((max, e) => (e.connectedAt > max ? e.connectedAt : max), "");
  const updated = newest ? localDateTime(newest) : null;

  return (
    onThisDaySection(entries, today) +
    `<section class="page-section">` +
    sectionHead("过去一年", yearStats(lastYear)) +
    `<div class="thought-content heatmap-card">` +
    heatmap({ start, end: addDays(mondayOf(today), 6), today, firstEntry, byDate, link: (d) => `/calendar#d-${d}` }) +
    `</div></section>` +
    `<section class="page-section">` +
    sectionHead("全部日志", updated ? [`更新于 ${updated.date} ${updated.time}`] : []) +
    entryList(entries) +
    `</section>`
  );
}

function pagerLink(target: Entry | undefined, dir: "prev" | "next"): string {
  const cls = `entry-pager-link is-${dir}`;
  const label = dir === "prev" ? "← 上一篇" : "下一篇 →";
  if (!target) return `<span class="${cls} is-empty" aria-hidden="true"></span>`;
  const title = displayTitle(target) || truncate(plainText(target), 40) || target.date;
  return (
    `<a class="${cls}" href="/entry/${encodeURIComponent(target.id)}" rel="${dir}">` +
    `<span class="entry-pager-meta"><span>${label}</span><span>${target.date}</span></span>` +
    `<span class="entry-pager-title">${escapeHtml(title)}</span>` +
    `</a>`
  );
}

export function renderEntryMain(entry: Entry, related: Entry[], older?: Entry, newer?: Entry, graph = ""): string {
  const title = displayTitle(entry);
  const written = localDateTime(entry.connectedAt);
  const writtenLabel = written.date === entry.date ? written.time : `${written.date.slice(5)} ${written.time}`;
  const description =
    entry.kind !== "link" && entry.descriptionHtml.trim() && entry.kind !== "text"
      ? `<div class="entry-description">${entry.descriptionHtml}</div>`
      : "";

  return (
    `<article class="entry">` +
    `<header class="entry-head">` +
    `<div class="entry-date"><span>${entry.date}</span><span>${weekdayName(entry.date)}</span>` +
    (written.time ? `<span>写于 ${writtenLabel}</span>` : "") +
    `</div>` +
    (title ? `<h1 class="entry-title">${escapeHtml(title)}</h1>` : "") +
    `</header>` +
    `<div class="thought-content entry-body" data-type="${escapeHtml(entry.kind)}">${renderContent(entry)}${description}</div>` +
    `<div class="entry-foot"><a href="${escapeHtml(arenaBlockUrl(entry.id))}" target="_blank" rel="noopener">Are.na</a></div>` +
    `</article>` +
    (older || newer ? `<nav class="entry-pager" aria-label="上一篇和下一篇">${pagerLink(older, "prev")}${pagerLink(newer, "next")}</nav>` : "") +
    (related.length ? `<section class="page-section">${sectionHead("相关日志")}${graph}${entryList(related)}</section>` : "")
  );
}

export function renderCalendarMain(snapshot: Snapshot, now = Date.now(), graph = ""): string {
  const entries = snapshot.entries;
  const today = todayLocal(now);
  const byDate = countByDate(entries);
  if (!entries.length) return "";

  const firstEntry = entries[entries.length - 1].date;
  const firstYear = Number(firstEntry.slice(0, 4));
  const thisYear = Number(today.slice(0, 4));

  const years: string[] = [];
  for (let year = thisYear; year >= firstYear; year--) {
    const inYear = entries.filter((e) => e.date.startsWith(`${year}-`));
    years.push(
      `<section class="page-section">` +
        sectionHead(String(year), yearStats(inYear)) +
        `<div class="thought-content heatmap-card">` +
        heatmap({ start: `${year}-01-01`, end: `${year}-12-31`, today, firstEntry, byDate, link: (d) => `#d-${d}` }) +
        `</div></section>`
    );
  }

  const latest = entries.find((e) => e.date <= today)?.date || entries[0].date;
  const days = [...byDate.keys()]
    .sort()
    .reverse()
    .map(
      (date) =>
        `<section class="day-panel${date === latest ? " is-default" : ""}" id="d-${date}">` +
        sectionHead(`${date} ${weekdayName(date)}`, [`${byDate.get(date)!.length} 篇`]) +
        entryList(byDate.get(date)!) +
        `</section>`
    )
    .join("");

  return (
    years.join("") +
    `<div class="day-panels">${days}</div>` +
    (graph ? `<section class="page-section needs-js">${sectionHead("关联")}${graph}</section>` : "")
  );
}

export function renderNotFoundMain(): string {
  return `<section class="page-section page-empty"><p>找不到这篇日志。</p><p><a class="footer-link" href="/">Index</a></p></section>`;
}
