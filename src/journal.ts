// The whole channel as one KV snapshot, plus bge-m3 embeddings and each entry's related entries.
// Written by the cron (see `runSync`); read by /, /entry/:id, /calendar and /random.
//
// Free-plan budget: 10ms CPU per invocation. So a cron run does one kind of work:
// either re-sync the snapshot (when the channel changed, or every few hours), or embed a
// small batch of entries and update related lists incrementally.

import { ARENA_API_BASE, Block, fetchChannelPage, stripLeadingDate, toPlainText } from "./render";

// --- Bindings (only what we use) --------------------------------------------

export type KV = {
  get(key: string, type: "json"): Promise<any>;
  get(key: string, type: "arrayBuffer"): Promise<ArrayBuffer | null>;
  put(key: string, value: string | ArrayBuffer): Promise<void>;
  delete(key: string): Promise<void>;
};

export type JournalEnv = {
  CHANNEL_SLUG: string;
  JOURNAL: KV;
  AI: { run(model: string, input: unknown): Promise<any> };
};

const KEY = {
  snapshot: "v1:snapshot",
  state: "v1:state",
  pending: "v1:pending",
  vecIndex: "v1:vec:index",
  vecData: "v1:vec:data",
  related: "v1:related",
};

// --- Entries and dates -------------------------------------------------------

export type Entry = Block & {
  date: string; // YYYY-MM-DD, from the title if it has one, else connectedAt in UTC+8
  time: string; // HH:MM of connectedAt in UTC+8
};

export type Snapshot = {
  syncedAt: string;
  entries: Entry[]; // newest first
};

const TZ_OFFSET_MS = 8 * 60 * 60 * 1000; // dates are shown and computed in UTC+8

const pad = (n: number | string) => String(n).padStart(2, "0");

/** "2026-12-18" and "21:41" for an ISO time, in UTC+8. */
export function localDateTime(iso: string): { date: string; time: string } {
  const ms = new Date(iso).getTime();
  if (Number.isNaN(ms)) return { date: "", time: "" };
  const s = new Date(ms + TZ_OFFSET_MS).toISOString();
  return { date: s.slice(0, 10), time: s.slice(11, 16) };
}

export function todayLocal(now = Date.now()): string {
  return new Date(now + TZ_OFFSET_MS).toISOString().slice(0, 10);
}

function validDate(y: string, m: string, d: string): string | null {
  const mm = Number(m);
  const dd = Number(d);
  if (mm < 1 || mm > 12 || dd < 1 || dd > 31) return null;
  return `${y}-${pad(mm)}-${pad(dd)}`;
}

// "2026-11-27 地下铁", "20260701 x", "260701 失去兴趣", "happy birthday @15 26.6.9"
export function titleDate(title: string): string | null {
  const t = title.trim();
  let m: RegExpMatchArray | null;
  if ((m = t.match(/^(20\d\d)[-./](\d{1,2})[-./](\d{1,2})/))) return validDate(m[1], m[2], m[3]);
  if ((m = t.match(/^(20\d\d)(\d\d)(\d\d)\b/))) return validDate(m[1], m[2], m[3]);
  if ((m = t.match(/^(\d\d)(\d\d)(\d\d)\b/))) return validDate(`20${m[1]}`, m[2], m[3]);
  if ((m = t.match(/\b(\d\d)\.(\d{1,2})\.(\d{1,2})\b/))) return validDate(`20${m[1]}`, m[2], m[3]);
  return null;
}

function toEntry(block: Block): Entry {
  const local = localDateTime(block.connectedAt);
  return { ...block, date: titleDate(block.title) || local.date, time: local.time };
}

function compareEntries(a: Entry, b: Entry): number {
  if (a.date !== b.date) return a.date < b.date ? 1 : -1;
  return a.connectedAt < b.connectedAt ? 1 : a.connectedAt > b.connectedAt ? -1 : 0;
}

/** Title without its leading date, for display. */
export function displayTitle(entry: Entry): string {
  return stripLeadingDate(entry.title).trim();
}

/** The entry's words as plain text (body for text blocks, description otherwise). */
export function plainText(entry: Entry): string {
  const body = entry.kind === "text" ? toPlainText(entry.textHtml, entry.textPlain) : "";
  return body || toPlainText(entry.descriptionHtml, entry.descriptionPlain);
}

// --- Snapshot ---------------------------------------------------------------

const PER_PAGE = 100;
const MAX_PAGES = 20;

async function fetchAllEntries(slug: string): Promise<Entry[]> {
  const blocks: Block[] = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const result = await fetchChannelPage(slug, page, PER_PAGE);
    blocks.push(...result.blocks);
    if (!result.hasMorePages) break;
  }
  const seen = new Set<string>();
  return blocks
    .filter((b) => (seen.has(b.id) ? false : (seen.add(b.id), true)))
    .map(toEntry)
    .sort(compareEntries);
}

/** Cheap change signal: the channel's updated_at and its number of contents. */
async function fetchChannelSignature(slug: string): Promise<string> {
  const response = await fetch(`${ARENA_API_BASE}/channels/${encodeURIComponent(slug)}`, {
    headers: { Accept: "application/json" },
  });
  if (!response.ok) throw new Error(`Are.na responded ${response.status}`);
  const channel = (await response.json()) as { updated_at?: string; counts?: { contents?: number } };
  return `${channel.updated_at || ""}|${channel.counts?.contents ?? ""}`;
}

function hashString(input: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

type State = { signature: string; fullSyncAt: number; hash: string };

const FULL_SYNC_MS = 6 * 60 * 60 * 1000; // also catches edits, which don't touch the channel's updated_at

let memo: { snapshot: Snapshot; at: number } | null = null;
const MEMO_MS = 60 * 1000;

/** Fetch the channel, store the snapshot and queue entries whose text needs (re)embedding. */
export async function syncSnapshot(env: JournalEnv, signature?: string): Promise<Snapshot> {
  const [entries, state, sig] = await Promise.all([
    fetchAllEntries(env.CHANNEL_SLUG),
    env.JOURNAL.get(KEY.state, "json") as Promise<State | null>,
    signature !== undefined ? Promise.resolve(signature) : fetchChannelSignature(env.CHANNEL_SLUG).catch(() => ""),
  ]);

  const body = JSON.stringify(entries);
  const hash = hashString(body);
  const snapshot: Snapshot = { syncedAt: new Date().toISOString(), entries };

  if (!state || state.hash !== hash) {
    await env.JOURNAL.put(KEY.snapshot, JSON.stringify(snapshot));
    const index = ((await env.JOURNAL.get(KEY.vecIndex, "json")) as VecIndex | null) || emptyIndex();
    const pending = pendingFor(entries, index);
    if (pending.items.length || pending.remove.length) await env.JOURNAL.put(KEY.pending, JSON.stringify(pending));
    else await env.JOURNAL.delete(KEY.pending);
  }
  await env.JOURNAL.put(KEY.state, JSON.stringify({ signature: sig, fullSyncAt: Date.now(), hash } satisfies State));

  memo = { snapshot, at: Date.now() };
  return snapshot;
}

/** The snapshot from KV; on a cold start (no snapshot yet) it is built from Are.na. */
export async function loadSnapshot(env: JournalEnv): Promise<Snapshot> {
  if (memo && Date.now() - memo.at < MEMO_MS) return memo.snapshot;
  const stored = (await env.JOURNAL.get(KEY.snapshot, "json")) as Snapshot | null;
  if (stored) {
    memo = { snapshot: stored, at: Date.now() };
    return stored;
  }
  return syncSnapshot(env);
}

// --- Embeddings and related entries -----------------------------------------

const MODEL = "@cf/baai/bge-m3";
const EMBED_MIN_CHARS = 30; // shorter entries (bare images, links) don't take part
const EMBED_MAX_CHARS = 1500;
const BATCH = 6; // entries embedded per cron run: ~2-5ms CPU, well inside the free plan's 10ms
const TOP_K = 5;

type VecIndex = { dim: number; ids: string[]; hashes: string[] };
type Pending = { items: { id: string; hash: string; text: string }[]; remove: string[] };
export type Related = Record<string, [string, number][]>; // id -> [[otherId, similarity], ...] best first

const emptyIndex = (): VecIndex => ({ dim: 0, ids: [], hashes: [] });

function embedText(entry: Entry): string {
  const text = [displayTitle(entry), plainText(entry)].filter(Boolean).join("\n");
  return Array.from(text).slice(0, EMBED_MAX_CHARS).join("");
}

function pendingFor(entries: Entry[], index: VecIndex): Pending {
  const known = new Map(index.ids.map((id, i) => [id, index.hashes[i]]));
  const items: Pending["items"] = [];
  const wanted = new Set<string>();
  for (const entry of entries) {
    const text = embedText(entry);
    if (Array.from(text).length < EMBED_MIN_CHARS) continue;
    wanted.add(entry.id);
    const hash = hashString(text);
    if (known.get(entry.id) !== hash) items.push({ id: entry.id, hash, text });
  }
  return { items, remove: index.ids.filter((id) => !wanted.has(id)) };
}

function dot(data: Float32Array, a: number, b: number, dim: number): number {
  let s = 0;
  const oa = a * dim;
  const ob = b * dim;
  for (let i = 0; i < dim; i++) s += data[oa + i] * data[ob + i];
  return s;
}

function insertTop(list: [string, number][], id: string, score: number): [string, number][] {
  const next = list.filter(([other]) => other !== id);
  next.push([id, Math.round(score * 10000) / 10000]);
  next.sort((x, y) => y[1] - x[1]);
  return next.slice(0, TOP_K);
}

function topFor(row: number, ids: string[], data: Float32Array, dim: number): [string, number][] {
  let list: [string, number][] = [];
  for (let j = 0; j < ids.length; j++) {
    if (j === row) continue;
    const score = dot(data, row, j, dim);
    if (list.length < TOP_K || score > list[list.length - 1][1]) list = insertTop(list, ids[j], score);
  }
  return list;
}

/** Embed the next batch of pending entries and update related lists. */
async function processPending(env: JournalEnv, pending: Pending): Promise<void> {
  const [storedIndex, storedData, storedRelated] = await Promise.all([
    env.JOURNAL.get(KEY.vecIndex, "json") as Promise<VecIndex | null>,
    env.JOURNAL.get(KEY.vecData, "arrayBuffer"),
    env.JOURNAL.get(KEY.related, "json") as Promise<Related | null>,
  ]);
  const index = storedIndex || emptyIndex();
  let dim = index.dim;
  let data = storedData && dim ? new Float32Array(storedData) : new Float32Array(0);
  let ids = index.ids.slice();
  let hashes = index.hashes.slice();
  const related: Related = storedRelated || {};

  const batch = pending.items.slice(0, BATCH);
  const rest = pending.items.slice(BATCH);

  // Drop removed entries and old vectors of entries being re-embedded.
  const drop = new Set([...pending.remove, ...batch.map((item) => item.id)]);
  const recompute = new Set<string>();
  if (ids.some((id) => drop.has(id))) {
    const keep = ids.map((id, i) => (drop.has(id) ? -1 : i)).filter((i) => i >= 0);
    const next = new Float32Array(keep.length * dim);
    keep.forEach((from, to) => next.set(data.subarray(from * dim, (from + 1) * dim), to * dim));
    data = next;
    ids = keep.map((i) => ids[i]);
    hashes = keep.map((i) => hashes[i]);
  }
  for (const id of drop) delete related[id];
  for (const [id, list] of Object.entries(related)) {
    if (list.some(([other]) => drop.has(other))) recompute.add(id);
  }

  // Embed the batch and append it.
  if (batch.length) {
    const result = await env.AI.run(MODEL, { text: batch.map((item) => item.text) });
    const vectors: number[][] = result?.data || [];
    if (vectors.length !== batch.length) throw new Error(`Expected ${batch.length} embeddings, got ${vectors.length}`);
    if (!dim) dim = vectors[0].length;

    const first = ids.length;
    const next = new Float32Array((first + batch.length) * dim);
    next.set(data);
    vectors.forEach((vector, k) => {
      let norm = 0;
      for (const v of vector) norm += v * v;
      norm = Math.sqrt(norm) || 1;
      for (let i = 0; i < dim; i++) next[(first + k) * dim + i] = vector[i] / norm;
    });
    data = next;
    ids = ids.concat(batch.map((item) => item.id));
    hashes = hashes.concat(batch.map((item) => item.hash));

    // New rows get a full list; older rows take the new rows in if they rank.
    for (let row = first; row < ids.length; row++) {
      related[ids[row]] = topFor(row, ids, data, dim);
      for (let j = 0; j < first; j++) {
        if (recompute.has(ids[j])) continue;
        const list = related[ids[j]] || [];
        const score = dot(data, row, j, dim);
        if (list.length < TOP_K || score > list[list.length - 1][1]) related[ids[j]] = insertTop(list, ids[row], score);
      }
    }
  }

  // Lists that lost an entry are rebuilt from scratch.
  for (const id of recompute) {
    const row = ids.indexOf(id);
    if (row >= 0) related[id] = topFor(row, ids, data, dim);
    else delete related[id];
  }

  await Promise.all([
    env.JOURNAL.put(KEY.vecIndex, JSON.stringify({ dim, ids, hashes } satisfies VecIndex)),
    env.JOURNAL.put(KEY.vecData, data.buffer as ArrayBuffer),
    env.JOURNAL.put(KEY.related, JSON.stringify(related)),
    rest.length
      ? env.JOURNAL.put(KEY.pending, JSON.stringify({ items: rest, remove: [] } satisfies Pending))
      : env.JOURNAL.delete(KEY.pending),
  ]);
}

/** Every entry's related list in one read (the graphs need neighbours of neighbours). */
let relatedMemo: { related: Related; at: number } | null = null;

export async function loadRelatedMap(env: JournalEnv): Promise<Related> {
  if (relatedMemo && Date.now() - relatedMemo.at < MEMO_MS) return relatedMemo.related;
  const related = ((await env.JOURNAL.get(KEY.related, "json")) as Related | null) || {};
  relatedMemo = { related, at: Date.now() };
  return related;
}

// --- Cron --------------------------------------------------------------------

export async function runSync(env: JournalEnv): Promise<string> {
  const [state, signature] = await Promise.all([
    env.JOURNAL.get(KEY.state, "json") as Promise<State | null>,
    fetchChannelSignature(env.CHANNEL_SLUG),
  ]);

  const due = !state || state.signature !== signature || Date.now() - state.fullSyncAt > FULL_SYNC_MS;
  if (due) {
    const snapshot = await syncSnapshot(env, signature);
    return `synced ${snapshot.entries.length} entries`;
  }

  const pending = (await env.JOURNAL.get(KEY.pending, "json")) as Pending | null;
  if (pending && (pending.items.length || pending.remove.length)) {
    await processPending(env, pending);
    return `embedded ${Math.min(BATCH, pending.items.length)}, ${Math.max(0, pending.items.length - BATCH)} left`;
  }
  return "nothing to do";
}
