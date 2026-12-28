/*! Are.na journal embed v1 · https://journal.lok.computer
 * Used by https://l3on.site/journal — see README "Embed". Do not remove /embed/v1.js or /page/:n.
 * Logic only: no CSS, no inline styles. The host styles every class (README lists them).
 */
(() => {
  "use strict";
  const NS = "ArenaJournalEmbed";
  if (window[NS]) return window[NS].scan(); // included twice: just pick up new mounts

  const TIMEOUT_MS = 8000;
  const PREFETCH = "1000px";
  const HASH_PAGE_CAP = 10;
  const POPOVER = typeof HTMLElement.prototype.showPopover === "function";
  const TITLE_SEL = ".thought-title[data-tooltip-id]";
  const TIP_SEL = ".tooltip-content";

  let origin = "https://journal.lok.computer";
  try { origin = new URL(document.currentScript.src).origin; } catch (e) {}

  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text) n.textContent = text;
    return n;
  };
  const pad = (n) => String(n).padStart(2, "0");
  const smooth = () => (matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth");
  const byId = (scope, id) => scope.querySelector(`[id="${CSS.escape(id)}"]`);

  function scrollRootOf(node) {
    for (let p = node.parentElement; p && p !== document.body && p !== document.documentElement; p = p.parentElement) {
      if (/(auto|scroll)/.test(getComputedStyle(p).overflowY)) return p;
    }
    return null; // viewport
  }

  function mount(root) {
    if (!root || root.dataset.ajf) return;
    root.dataset.ajf = "1";
    const original = [...root.childNodes];
    try {
      setup(root, original);
    } catch (error) {
      console.error("[arena-journal] embed failed", error);
      root.replaceChildren(...original); // keep the host's fallback link
    }
  }

  function skeleton() {
    const box = el("div", "ajf-skeleton");
    box.setAttribute("aria-hidden", "true");
    for (let i = 0; i < 3; i++) {
      const card = el("div", "ajf-skeleton-card");
      card.append(el("div", "ajf-skeleton-meta"), el("div", "ajf-skeleton-body"));
      box.append(card);
    }
    return box;
  }

  function setup(root, original) {
    const base = (root.dataset.src || origin).replace(/\/+$/, "");
    const fallback = el("div", "ajf-fallback");
    fallback.append(...original);
    if (!fallback.querySelector("a")) {
      const a = el("a", "", "在 journal.lok.computer 阅读日志 →");
      a.href = base + "/";
      fallback.append(el("p")).firstChild.append(a);
    }

    const list = el("div", "ajf-list");
    const status = el("div", "ajf-status");
    const more = el("button", "ajf-more", "加载更多");
    const sentinel = el("div", "ajf-sentinel");
    const end = el("p", "ajf-end", "到底了。");
    more.type = "button";
    status.setAttribute("role", "status");
    sentinel.setAttribute("aria-hidden", "true");
    root.classList.add("ajf");
    root.replaceChildren(list, status, more, sentinel, end, fallback);

    let next = 1;
    let pages = 0;
    let busy = null;
    let failed = false;
    let io = null;

    // data-state on the mount: loading | ready | more | error | done.
    // Visibility uses the hidden attribute, so the embed is usable before any host CSS applies.
    const setState = (s) => {
      root.dataset.state = s;
      const loading = s === "loading" || s === "more";
      list.setAttribute("aria-busy", String(loading));
      more.hidden = !(s === "ready" || s === "more");
      more.textContent = s === "more" ? "加载中…" : "加载更多";
      if (s === "more") more.setAttribute("aria-disabled", "true");
      else more.removeAttribute("aria-disabled");
      status.hidden = s !== "error";
      end.hidden = s !== "done" || !pages;
      fallback.hidden = !(s === "error" || s === "done");
      sentinel.hidden = s === "done";
    };

    function finish() {
      next = 0;
      if (io) io.disconnect();
      io = null;
      setState("done");
    }

    function fail(error) {
      failed = true;
      console.error("[arena-journal] load failed", error);
      list.querySelectorAll(".ajf-skeleton").forEach((s) => s.remove());
      const retry = el("button", "ajf-retry", "重试");
      retry.type = "button";
      retry.onclick = () => {
        failed = false;
        status.replaceChildren();
        if (pages) loadMore();
        else load().then((ok) => ok && afterFirstPage());
      };
      const why = error && error.name === "AbortError" ? "（超时）" : "";
      const msg = el("span", "ajf-error", pages ? `更多日志加载失败${why}。` : `日志加载失败${why}。`);
      status.replaceChildren(msg, " ", retry);
      setState("error");
    }

    function localize(scope) {
      for (const t of scope.querySelectorAll("time[datetime]")) {
        const d = new Date(t.getAttribute("datetime"));
        if (!isNaN(d)) {
          t.textContent = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} @ ${pad(d.getHours())}:${pad(d.getMinutes())}`;
        }
      }
    }

    function append(html) {
      const tpl = el("template");
      tpl.innerHTML = html;
      const frag = tpl.content;
      for (const s of frag.querySelectorAll(".thought-container[id]")) {
        if (byId(list, s.id)) s.remove(); // pages shift when new blocks are added
      }
      for (const title of frag.querySelectorAll(TITLE_SEL)) {
        const tip = byId(frag, title.dataset.tooltipId);
        if (!tip) continue;
        title.tabIndex = 0;
        title.setAttribute("aria-describedby", tip.id);
        tip.removeAttribute("style"); // the fragment hides it inline; hidden/popover take over
        tip.setAttribute("role", "tooltip");
        if (POPOVER) {
          tip.popover = "auto";
          tip.addEventListener("toggle", (e) => e.newState === "closed" && tip === openTip && (openTip = null));
        } else {
          tip.hidden = true;
        }
      }
      localize(frag);
      const count = frag.querySelectorAll(".thought-container").length;
      list.querySelectorAll(".ajf-skeleton").forEach((s) => s.remove());
      list.append(frag);
      return count;
    }

    function load() {
      if (busy) return busy;
      if (!next) return Promise.resolve(false);
      const page = next;
      setState(pages ? "more" : "loading");
      if (!pages && !list.firstChild) list.append(skeleton());
      busy = (async () => {
        const ctl = new AbortController();
        const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
        try {
          const res = await fetch(`${base}/page/${page}`, { signal: ctl.signal, credentials: "omit" });
          if (res.status === 404) {
            list.querySelectorAll(".ajf-skeleton").forEach((s) => s.remove());
            finish();
            return false;
          }
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const html = await res.text();
          const header = res.headers.get("x-next-page");
          const count = append(html);
          pages++;
          next = header === null ? (count ? page + 1 : 0) : Number(header) || 0;
          if (next) setState("ready");
          else finish();
          return true;
        } catch (error) {
          fail(error);
          return false;
        } finally {
          clearTimeout(timer);
          busy = null;
        }
      })();
      return busy;
    }

    function loadMore() {
      if (failed) return;
      load().then((ok) => {
        // Re-observe so a sentinel that is still in range fires again.
        if (ok && io && next) {
          io.unobserve(sentinel);
          io.observe(sentinel);
        }
      });
    }

    // The deep-linked block stays marked until the reader does something (click, key, wheel or
    // touch scroll), then fades and #<id> leaves the URL, like the return marker on
    // journal.lok.computer. The date above each block is the link to copy.
    const DISMISS = ["pointerdown", "keydown", "wheel", "touchmove"];
    let marked = null;
    function dismiss() {
      if (marked && location.hash === "#" + encodeURIComponent(marked.id)) {
        history.replaceState(history.state, "", location.pathname + location.search);
      }
      unmark();
    }
    function unmark() {
      DISMISS.forEach((type) => document.removeEventListener(type, dismiss, { capture: true }));
      const card = marked;
      marked = null;
      if (!card) return;
      card.classList.add("ajf-target-out");
      setTimeout(() => card !== marked && card.classList.remove("ajf-target", "ajf-target-out"), 400);
    }
    function mark(card) {
      if (marked !== card) unmark();
      marked = card;
      card.classList.remove("ajf-target-out");
      card.classList.add("ajf-target");
      DISMISS.forEach((type) => document.addEventListener(type, dismiss, { capture: true, passive: true }));
    }

    // Initial page load jumps straight to the block ("auto"): smooth-scrolling across several pages
    // of content is slow. Later, user-triggered calls default to smooth (unless reduced motion).
    async function reveal(behavior = smooth()) {
      let id = "";
      try { id = decodeURIComponent(location.hash.slice(1)); } catch (e) {}
      if (!id) return unmark();
      const elsewhere = document.getElementById(id);
      if (elsewhere && !list.contains(elsewhere)) return; // the host's own anchor
      for (;;) {
        const target = byId(list, id);
        if (target) {
          target.scrollIntoView({ block: "start", behavior });
          mark(target);
          return;
        }
        if (!next || failed || pages >= HASH_PAGE_CAP || !(await load())) return;
      }
    }

    function afterFirstPage() {
      if (next && "IntersectionObserver" in window) {
        io = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && loadMore(), {
          root: scrollRootOf(root),
          rootMargin: PREFETCH,
        });
        io.observe(sentinel);
      }
      reveal("auto");
    }

    window.addEventListener("hashchange", () => pages && reveal());

    more.onclick = () => {
      failed = false;
      loadMore();
    };

    // --- Long-title tooltip ---------------------------------------------------
    // Native popover, opened with the title as its source, so the title is the popover's implicit
    // anchor and host CSS can place it with `position-area` (no inline coordinates).
    // Anchored popovers follow their title on scroll, so there is no scroll listener; all listeners are
    // delegated on the mount, and popover="auto" closes on Esc / tap outside.
    let openTip = null;
    let hideTimer = 0;

    function hide() {
      clearTimeout(hideTimer);
      const tip = openTip;
      if (!tip) return;
      openTip = null;
      if (POPOVER) { if (tip.matches(":popover-open")) tip.hidePopover(); }
      else tip.hidden = true;
    }
    function show(title) {
      clearTimeout(hideTimer);
      const tip = byId(root, title.dataset.tooltipId);
      if (!tip || tip === openTip) return;
      hide();
      if (POPOVER) {
        try { tip.showPopover({ source: title }); } catch (e) { tip.showPopover(); }
      } else {
        tip.hidden = false;
      }
      openTip = tip;
    }
    const laterHide = () => {
      clearTimeout(hideTimer);
      hideTimer = setTimeout(hide, 120);
    };
    const owner = (node) => node && node.closest && (node.closest(TITLE_SEL) || node.closest(TIP_SEL));

    root.addEventListener("mouseover", (e) => {
      const t = e.target.closest(TITLE_SEL);
      if (t) show(t);
      else if (e.target.closest(TIP_SEL)) clearTimeout(hideTimer);
    });
    root.addEventListener("mouseout", (e) => {
      const from = owner(e.target);
      if (from && owner(e.relatedTarget) !== from) laterHide();
    });
    root.addEventListener("focusin", (e) => {
      const t = e.target.closest(TITLE_SEL);
      if (t) show(t);
    });
    root.addEventListener("focusout", (e) => owner(e.target) && laterHide());
    root.addEventListener("click", (e) => {
      const t = e.target.closest(TITLE_SEL);
      if (t) show(t); // tap on touch screens
    });
    root.addEventListener("keydown", (e) => e.key === "Escape" && hide());

    load().then((ok) => ok && afterFirstPage());
  }

  function scan() {
    document.querySelectorAll("#arena-journal-feed, [data-arena-journal]").forEach(mount);
  }

  window[NS] = { version: 1, scan, mount };
  scan(); // the contract puts the script after the mount, so start fetching right away
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", scan, { once: true });
})();
