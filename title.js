// Header title hover, ported from the l3on.site theme: "Leon's Journal" turns into "❯ cd ~".
// Each hover / keyboard focus picks a style: typing, scramble or roll (never the same twice
// in a row); roll then goes up or down. Leaving reverses the same style.
// Not on the home page (the link would go nowhere). Without JS it is a plain link.
(() => {
  const a = document.getElementById("profile-name");
  if (!a || location.pathname === "/") return;
  const NAME = a.textContent.trim();
  const CMD = "❯ cd ~";
  const CMD_HTML = '<b>❯</b> cd ~<i class="t-cur"></i>';
  const GLYPHS = "!<>-_\\/[]{}=+*^?#01~$%";
  const reduce = matchMedia("(prefers-reduced-motion: reduce)");
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const any = (list) => list[Math.floor(Math.random() * list.length)];

  const fx = document.createElement("span");
  fx.className = "t-fx";
  fx.innerHTML =
    '<span class="t-sr"></span><span class="t-live" aria-hidden="true"></span>' +
    '<span class="t-name" aria-hidden="true"></span><span class="t-cmd" aria-hidden="true">' + CMD_HTML + "</span>";
  a.replaceChildren(fx);
  const [sr, live, name] = fx.children;
  sr.textContent = live.textContent = name.textContent = NAME;

  let run = 0;
  let on = false;
  let mode = "";
  let style = "";
  const show = (text) => { live.textContent = text; };
  const done = () => { live.innerHTML = CMD_HTML; };
  const reset = () => show(NAME);

  async function type(target, id, del, add) {
    let cur = live.textContent;
    while (cur.length && !target.startsWith(cur)) {
      cur = cur.slice(0, -1);
      show(cur + "▌");
      await sleep(del);
      if (id !== run) return false;
    }
    for (const ch of [...target].slice([...cur].length)) {
      cur += ch;
      show(cur + "▌");
      await sleep(add);
      if (id !== run) return false;
    }
    return true;
  }

  function scramble(from, to, id) {
    return new Promise((res) => {
      const T = [...to];
      const q = [];
      for (let i = 0; i < Math.max(from.length, T.length); i++) {
        const s = Math.floor(Math.random() * 8);
        q.push({ f: from[i] || "", t: T[i] || "", s, e: s + 6 + Math.floor(Math.random() * 10), c: "" });
      }
      let f = 0;
      const tick = () => {
        if (id !== run) return res(false);
        let out = "";
        let fin = 0;
        for (const x of q) {
          if (f >= x.e) { fin++; out += x.t; }
          else if (f >= x.s) { if (!x.c || Math.random() < 0.3) x.c = any(GLYPHS); out += x.c; }
          else out += x.f;
        }
        live.textContent = out;
        if (fin === q.length) return res(true);
        f++;
        requestAnimationFrame(tick);
      };
      tick();
    });
  }

  async function enter() {
    const id = ++run;
    fx.removeAttribute("data-on");
    reset();
    style = any(["type", "scramble", "roll"].filter((x) => x !== style));
    mode = style === "roll" ? any(["up", "down"]) : style;
    fx.classList.add("t-nt");
    fx.dataset.mode = mode;
    void fx.offsetWidth;
    fx.classList.remove("t-nt");
    if (style === "roll") return requestAnimationFrame(() => { if (id === run) fx.setAttribute("data-on", ""); });
    if (reduce.matches) return done();
    const ok = mode === "type" ? await type(CMD, id, 18, 45) : await scramble(NAME, CMD, id);
    if (ok && id === run) done();
  }

  async function leave() {
    const id = ++run;
    if (style === "roll") return fx.removeAttribute("data-on");
    if (reduce.matches) return reset();
    live.textContent = CMD;
    const ok = mode === "type" ? await type(NAME, id, 14, 16) : await scramble(CMD, NAME, id);
    if (ok && id === run) reset();
  }

  const go = () => { if (!on) { on = true; enter(); } };
  const back = () => { if (on) { on = false; leave(); } };
  a.addEventListener("pointerenter", (e) => { if (e.pointerType === "mouse") go(); });
  a.addEventListener("pointerleave", (e) => { if (e.pointerType === "mouse" && document.activeElement !== a) back(); });
  a.addEventListener("focus", () => { if (a.matches(":focus-visible")) go(); });
  a.addEventListener("blur", back);
  addEventListener("pageshow", (e) => {
    if (e.persisted) { run++; on = false; fx.removeAttribute("data-on"); reset(); }
  });
})();
