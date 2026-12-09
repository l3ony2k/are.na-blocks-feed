// Smoke test for the routes l3on.site/journal depends on.
// Usage: npm run smoke [-- <base-url>]   (default http://localhost:8787, or $SMOKE_BASE)
const base = (process.argv[2] || process.env.SMOKE_BASE || "http://localhost:8787").replace(/\/+$/, "");
const origin = "https://l3on.site";
let failures = 0;

function check(ok, label, detail = "") {
  console.log(`${ok ? "ok  " : "FAIL"} ${label}${detail ? ` (${detail})` : ""}`);
  if (!ok) failures++;
}

async function get(path) {
  const res = await fetch(base + path, { headers: { origin } });
  return { res, body: await res.text() };
}

try {
  const embed = await get("/embed/v1.js");
  check(embed.res.status === 200, "GET /embed/v1.js -> 200", String(embed.res.status));
  check(embed.res.headers.get("access-control-allow-origin") === "*", "/embed/v1.js has CORS *");
  check(/javascript/.test(embed.res.headers.get("content-type") || ""), "/embed/v1.js is JavaScript");
  check(embed.body.includes("ArenaJournalEmbed"), "/embed/v1.js body looks like the embed");

  const alias = await get("/embed.js");
  check(alias.res.status === 200 && alias.body === embed.body, "GET /embed.js is an alias of v1");

  for (let pass = 1; pass <= 2; pass++) {
    // The second request is normally served from the edge cache; CORS must survive that.
    const page = await get("/page/1");
    const cache = page.res.headers.get("x-edge-cache") || "-";
    check(page.res.status === 200, `GET /page/1 -> 200 [pass ${pass}]`, `${page.res.status}, cache ${cache}`);
    check(page.res.headers.get("access-control-allow-origin") === "*", `/page/1 has CORS * [pass ${pass}]`);
    check(page.body.includes('class="thought-container"'), `/page/1 contains .thought-container [pass ${pass}]`);
  }

  // l3on.site homepage reads /latest.json.
  const latest = await get("/latest.json?n=5");
  check(latest.res.status === 200, "GET /latest.json?n=5 -> 200", String(latest.res.status));
  check(latest.res.headers.get("access-control-allow-origin") === "*", "/latest.json has CORS *");
  let latestJson = null;
  try { latestJson = JSON.parse(latest.body); } catch {}
  check(!!latestJson && typeof latestJson.total === "number", "/latest.json has a numeric total");
  check(!!latestJson && Array.isArray(latestJson.items) && latestJson.items.length === 5, "/latest.json has 5 items");

  const missing = await get("/page/0");
  check(missing.res.status === 404, "GET /page/0 -> 404", String(missing.res.status));
} catch (error) {
  check(false, `request to ${base} failed`, error.message);
}

console.log(failures ? `\n${failures} check(s) failed` : "\nall checks passed");
process.exit(failures ? 1 : 0);
