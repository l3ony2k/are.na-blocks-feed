(function () {
  "use strict";

  // Blocks are rendered by the Worker. This script only handles:
  // local-time dates, infinite scroll (/page/:n fragments), masonry layout and #block links.

  var LOADER_TEXT = "Loading more...";
  var PREFETCH_MARGIN = 800;

  function pad(n) {
    return n < 10 ? "0" + n : String(n);
  }

  function formatLocalDate(date) {
    return (
      date.getFullYear() + "-" + pad(date.getMonth() + 1) + "-" + pad(date.getDate()) +
      " @ " + pad(date.getHours()) + ":" + pad(date.getMinutes())
    );
  }

  // The server renders UTC; show the visitor's local time instead.
  function localizeDates(root) {
    Array.prototype.forEach.call(root.querySelectorAll("time[datetime]:not([data-local])"), function (el) {
      var date = new Date(el.getAttribute("datetime"));
      if (!isNaN(date.getTime())) {
        el.textContent = formatLocalDate(date);
      }
      el.setAttribute("data-local", "");
    });
  }

  // --- Title cards and the type filter (moved here from theme.js: only /all has them) ---

  // Title descriptions are hover cards (they can hold links): open after the pointer rests,
  // keep a short grace time so the pointer can reach the card, and switch at once between
  // neighbouring titles. Touch opens on tap, keyboard on focus.
  const TOOLTIP_OPEN_DELAY = 700;
  const TOOLTIP_CLOSE_GRACE = 300;
  const TOOLTIP_WARM_WINDOW = 400;
  let activeTooltip = null; // { title, card, hideNow }
  let lastTooltipHiddenAt = 0;
  let lastPointerType = "mouse";

  const hideActiveTooltip = () => {
    if (activeTooltip) activeTooltip.hideNow();
  };

  const setupTooltipGlobals = () => {
    document.addEventListener("pointerdown", (event) => {
      lastPointerType = event.pointerType || "mouse";
      if (
        activeTooltip &&
        !activeTooltip.title.contains(event.target) &&
        !activeTooltip.card.contains(event.target)
      ) {
        hideActiveTooltip();
      }
    }, true);

    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && activeTooltip) {
        const { title } = activeTooltip;
        hideActiveTooltip();
        title.focus();
      }
    });

    // The card is position: fixed, so it would float away from its title while scrolling.
    window.addEventListener("scroll", hideActiveTooltip, { passive: true });
  };

  const setupTooltips = () => {
    const titleElements = document.querySelectorAll(".thought-title[data-tooltip-id]");

    titleElements.forEach((titleElement) => {
      if (titleElement.getAttribute("data-tooltip-bound") === "true") {
        return;
      }

      const tooltipId = titleElement.getAttribute("data-tooltip-id");
      if (!tooltipId) return;

      const tooltipContent = document.getElementById(tooltipId);
      if (!tooltipContent) return;

      titleElement.setAttribute("data-tooltip-bound", "true");
      titleElement.setAttribute("tabindex", "0");
      titleElement.setAttribute("aria-describedby", tooltipId);
      tooltipContent.setAttribute("role", "tooltip");

      let openTimer = null;
      let hideTimer = null;
      const isOpen = () => tooltipContent.style.display === "block";
      const clearTimers = () => {
        clearTimeout(openTimer);
        clearTimeout(hideTimer);
        openTimer = hideTimer = null;
      };

      const position = () => {
        const rect = titleElement.getBoundingClientRect();
        tooltipContent.style.left = `${rect.left}px`;
        tooltipContent.style.top = `${rect.top - tooltipContent.offsetHeight - 10}px`;

        const tooltipRect = tooltipContent.getBoundingClientRect();
        if (tooltipRect.left < 0) {
          tooltipContent.style.left = "10px";
        }
        if (tooltipRect.right > window.innerWidth) {
          tooltipContent.style.left = `${window.innerWidth - tooltipRect.width - 10}px`;
        }
        if (tooltipRect.top < 0) {
          tooltipContent.style.top = `${rect.bottom + 10}px`;
        }
      };

      const api = { title: titleElement, card: tooltipContent, hideNow: null };

      const show = () => {
        clearTimers();
        if (activeTooltip && activeTooltip !== api) activeTooltip.hideNow();
        tooltipContent.style.display = "block";
        position();
        activeTooltip = api;
      };

      const hideNow = () => {
        clearTimers();
        if (isOpen()) {
          tooltipContent.style.display = "none";
          lastTooltipHiddenAt = Date.now();
        }
        if (activeTooltip === api) activeTooltip = null;
      };
      api.hideNow = hideNow;

      const scheduleShow = () => {
        clearTimeout(hideTimer);
        hideTimer = null;
        if (isOpen() || openTimer) return;
        const warm = activeTooltip || Date.now() - lastTooltipHiddenAt < TOOLTIP_WARM_WINDOW;
        if (warm) show();
        else openTimer = setTimeout(show, TOOLTIP_OPEN_DELAY);
      };

      const scheduleHide = () => {
        clearTimeout(openTimer);
        openTimer = null;
        if (isOpen() && !hideTimer) hideTimer = setTimeout(hideNow, TOOLTIP_CLOSE_GRACE);
      };

      const onMouse = (handler) => (event) => {
        if (event.pointerType === "mouse") handler();
      };

      titleElement.addEventListener("pointerenter", onMouse(scheduleShow));
      titleElement.addEventListener("pointerleave", onMouse(scheduleHide));
      tooltipContent.addEventListener("pointerenter", onMouse(scheduleShow));
      tooltipContent.addEventListener("pointerleave", onMouse(scheduleHide));

      // Touch and pen have no hover: a tap toggles the card.
      titleElement.addEventListener("click", () => {
        if (lastPointerType === "mouse") return;
        if (isOpen()) hideNow();
        else show();
      });

      titleElement.addEventListener("focus", () => {
        if (titleElement.matches(":focus-visible")) show();
      });
      titleElement.addEventListener("blur", (event) => {
        if (!tooltipContent.contains(event.relatedTarget)) scheduleHide();
      });
      tooltipContent.addEventListener("focusout", (event) => {
        if (event.relatedTarget !== titleElement && !tooltipContent.contains(event.relatedTarget)) scheduleHide();
      });
    });
  };

  // Types shown (the Filter section of Settings). Empty means All.
  const activeTypes = new Set();

  const FILTER_TYPES = () =>
    Array.from(document.querySelectorAll('[data-filter]'))
      .map(btn => btn.getAttribute('data-filter'))
      .filter(type => type !== 'all');

  // All clears the others; picking types clears All; picking every type (or none) is All again.
  const toggleFilter = (type) => {
    if (type === 'all') {
      activeTypes.clear();
    } else {
      if (activeTypes.has(type)) activeTypes.delete(type);
      else activeTypes.add(type);
      if (activeTypes.size === FILTER_TYPES().length) activeTypes.clear();
    }
    applyFilter();
  };

  const applyFilter = () => {
    const showAll = activeTypes.size === 0;
    document.documentElement.setAttribute('data-active-filter', showAll ? 'all' : Array.from(activeTypes).join(' '));

    document.querySelectorAll('[data-filter]').forEach(btn => {
      const type = btn.getAttribute('data-filter');
      const on = type === 'all' ? showAll : activeTypes.has(type);
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-checked', String(on));
    });

    let visibleCount = 0;
    document.querySelectorAll('.thought-container').forEach(el => {
      if (showAll || activeTypes.has(el.getAttribute('data-type'))) {
        el.classList.remove('block-hidden');
        visibleCount++;
      } else {
        el.classList.add('block-hidden');
      }
    });

    // Say so when a filter matches nothing that has loaded, instead of a blank feed.
    // More pages keep loading underneath; this hides again as soon as a match arrives.
    const emptyState = document.getElementById('filter-empty');
    if (emptyState) {
      const empty = !showAll && visibleCount === 0;
      emptyState.hidden = !empty;
      if (empty) {
        const labels = Array.from(activeTypes).map(type => {
          const btn = document.querySelector(`[data-filter="${type}"]`);
          return btn ? btn.textContent.toLowerCase() : type;
        });
        document.getElementById('filter-empty-text').textContent = `No ${labels.join(' or ')} entries yet`;
      }
    }

    // Update masonry blocks and layout
    if (window.msnry) {
      // Tell masonry to ignore hidden items
      window.msnry.options.itemSelector = '.thought-container:not(.block-hidden)';
      window.msnry.reloadItems();
      window.msnry.layout();
    }
  };

  // Run on load and after each page of the feed is added.
  const enhanceCards = () => {
    setupTooltips();
    applyFilter();
  };

  document.addEventListener("DOMContentLoaded", function () {
    var contentArea = document.getElementById("content-area");
    var inner = contentArea ? contentArea.querySelector(".content-inner") : null;
    if (!inner) return;

    var nextPage = Number(contentArea.getAttribute("data-next-page")) || 0;
    var loadingPromise = null;
    var observer = null;
    var msnry = null;
    var layoutDebounceTimer = null;

    var sentinel = document.createElement("div");
    sentinel.id = "pagination-sentinel";
    sentinel.setAttribute("aria-hidden", "true");

    var loader = document.createElement("div");
    loader.id = "infinite-loader";
    loader.textContent = LOADER_TEXT;

    // --- Layout ---------------------------------------------------------------

    // Browsers with native masonry (CSS Grid Lanes) lay out Wide/XWide in CSS alone. Others use
    // Masonry.js, loaded only when a column layout is first chosen.
    var NATIVE_MASONRY = !!(window.CSS && CSS.supports && CSS.supports("display", "grid-lanes"));
    var masonryLoading = false;

    function loadMasonry() {
      if (masonryLoading) return;
      var meta = document.querySelector('meta[name="masonry-src"]');
      if (!meta) return;
      masonryLoading = true;
      var script = document.createElement("script");
      script.src = meta.getAttribute("content");
      script.onload = syncLayoutEngine;
      document.head.appendChild(script);
    }

    function isMasonryLayout() {
      return !NATIVE_MASONRY && !document.documentElement.classList.contains("layout-feed");
    }

    function clearInlineLayoutStyles() {
      var reset = function (element, properties) {
        properties.forEach(function (property) {
          element.style.removeProperty(property);
        });
        if (!element.getAttribute("style")) element.removeAttribute("style");
      };

      reset(inner, ["position", "height", "width"]);
      Array.prototype.forEach.call(inner.querySelectorAll(".thought-container"), function (el) {
        reset(el, ["position", "left", "right", "top", "bottom"]);
      });
    }

    function debouncedLayout() {
      if (!msnry) return;
      clearTimeout(layoutDebounceTimer);
      layoutDebounceTimer = setTimeout(function () {
        if (msnry) msnry.layout();
      }, 100);
    }

    // Re-layout when any block changes size (images loading, embeds resizing).
    var resizeObserver = new ResizeObserver(debouncedLayout);

    function observeItems(elements) {
      elements.forEach(function (el) {
        resizeObserver.observe(el);
      });
    }

    function syncLayoutEngine() {
      if (!isMasonryLayout()) {
        if (msnry) {
          msnry.destroy();
          msnry = null;
        }
        clearInlineLayoutStyles();
        window.msnry = null;
        return;
      }

      if (typeof Masonry === "undefined") {
        loadMasonry();
        return;
      }

      if (!msnry) {
        msnry = new Masonry(inner, {
          itemSelector: ".thought-container:not(.block-hidden)",
          columnWidth: ".grid-sizer",
          gutter: ".gutter-sizer",
          percentPosition: false,
          transitionDuration: 0,
        });
        observeItems(Array.prototype.slice.call(inner.querySelectorAll(".thought-container")));
      }

      if (msnry) {
        msnry.options.itemSelector = ".thought-container:not(.block-hidden)";
        msnry.reloadItems();
        msnry.layout();
        window.msnry = msnry;
      }
    }

    // --- Pagination -----------------------------------------------------------

    function appendFragment(html) {
      var template = document.createElement("template");
      template.innerHTML = html;

      // Drop blocks we already have (pages can shift when new blocks are added).
      Array.prototype.forEach.call(template.content.querySelectorAll(".thought-container[id]"), function (el) {
        if (document.getElementById(el.id)) el.remove();
      });

      var newElements = Array.prototype.slice.call(template.content.children);
      inner.appendChild(template.content);
      return newElements;
    }

    function finishPagination() {
      nextPage = 0;
      if (observer) observer.disconnect();
      if (!loader.classList.contains("error")) loader.remove();
      sentinel.remove();
    }

    function loadNextPage() {
      if (loadingPromise) return loadingPromise;
      if (!nextPage) return Promise.resolve(false);

      loader.textContent = LOADER_TEXT;
      loader.classList.remove("error");
      loader.classList.add("active");

      loadingPromise = fetch("/page/" + nextPage, { headers: { Accept: "text/html" } })
        .then(function (response) {
          if (!response.ok) throw new Error("Request failed with status " + response.status);
          var following = Number(response.headers.get("x-next-page")) || 0;
          return response.text().then(function (html) {
            return { html: html, following: following };
          });
        })
        .then(function (result) {
          var newElements = appendFragment(result.html);
          localizeDates(inner);

          enhanceCards();

          if (msnry) {
            observeItems(newElements);
            msnry.reloadItems();
            msnry.layout();
          }

          nextPage = result.following;
          loader.classList.remove("active");
          if (!nextPage) finishPagination();
          return true;
        })
        .catch(function (error) {
          console.error("Unable to load more blocks", error);
          loader.textContent = "Unable to load more right now.";
          loader.classList.add("error", "active");
          finishPagination();
          return false;
        })
        .then(function (loaded) {
          loadingPromise = null;
          return loaded;
        });

      return loadingPromise;
    }

    // --- #block-id deep links -------------------------------------------------

    var marker = createReturnMarker(inner);

    function revealHashTarget() {
      var targetId = window.location.hash ? decodeURIComponent(window.location.hash.slice(1)) : "";
      if (!targetId) return;

      (function step() {
        var block = document.getElementById(targetId);
        if (block) {
          block.scrollIntoView({ behavior: "smooth", block: "start" });
          if (block.classList.contains("thought-container")) marker.mark(block);
          return;
        }
        if (!nextPage) return;
        loadNextPage().then(function (loaded) {
          if (loaded) step();
        });
      })();
    }

    // --- Init -----------------------------------------------------------------

    localizeDates(inner);
    syncLayoutEngine();
    // theme.js announces a Layout change from Settings.
    document.addEventListener("journal:layout", function () {
      syncLayoutEngine();
      applyFilter();
    });

    // Opening Settings may lead to Wide/XWide: fetch Masonry.js now so the switch is instant.
    var settingsToggle = document.getElementById("settings-toggle");
    if (settingsToggle && !NATIVE_MASONRY) settingsToggle.addEventListener("click", loadMasonry);

    setupTooltipGlobals();
    enhanceCards();
    Array.prototype.forEach.call(document.querySelectorAll(".dropdown-item[data-filter]"), function (item) {
      item.addEventListener("click", function () { toggleFilter(item.getAttribute("data-filter")); });
    });
    var showAll = document.getElementById("filter-show-all");
    if (showAll) showAll.addEventListener("click", function () { toggleFilter("all"); });

    if (nextPage) {
      contentArea.appendChild(sentinel);
      contentArea.appendChild(loader);

      // Fires once on observe as well, so a short first page loads the next one immediately.
      observer = new IntersectionObserver(
        function (entries) {
          if (entries.some(function (entry) { return entry.isIntersecting; })) {
            loadNextPage().then(function (loaded) {
              // Keep filling while the sentinel is still on screen.
              if (loaded && nextPage && observer) {
                observer.unobserve(sentinel);
                observer.observe(sentinel);
              }
            });
          }
        },
        // The page itself scrolls (the root viewport), so observe against the viewport.
        { root: null, rootMargin: PREFETCH_MARGIN + "px", threshold: 0 }
      );
      observer.observe(sentinel);
    }

    var entryWindow = initEntryWindow(inner, marker);

    // Coming back from an entry page: the id was saved in this history entry's state on the
    // way out (nothing visible changed then). Only now is #<id> put in the URL and the card
    // outlined. A restore from the back/forward cache fires pageshow instead of reloading.
    function takeReturnId() {
      var state = history.state;
      var id = state && state.journalReturn;
      if (!id) return "";
      var rest = {};
      Object.keys(state).forEach(function (key) { if (key !== "journalReturn") rest[key] = state[key]; });
      history.replaceState(rest, "", location.pathname + location.search + "#" + encodeURIComponent(id));
      return id;
    }

    takeReturnId();
    revealHashTarget();
    window.addEventListener("hashchange", revealHashTarget);
    window.addEventListener("pageshow", function (event) {
      if (!event.persisted) return;
      var id = takeReturnId();
      if (!id) return;
      entryWindow.close();
      var card = document.getElementById(id);
      if (card) marker.mark(card);
    });
  });

  // --- "You came from here" -------------------------------------------------------
  // /all#<id> is only a return marker (the shareable link is /entry/<id>). Leaving for an entry
  // page first rewrites this history entry to /all#<id>, so Back lands on the card, outlined.
  // The outline stays until the reader does something (click, key, wheel or touch scroll),
  // then fades, and #<id> is dropped from the URL so a reload doesn't bring it back.

  function createReturnMarker(inner) {
    var current = null;
    var armed = false;
    var EVENTS = ["pointerdown", "keydown", "wheel", "touchmove"];

    function dismiss() {
      disarm();
      if (current) {
        var el = current;
        current = null;
        el.classList.add("is-target-out");
        setTimeout(function () { el.classList.remove("is-target", "is-target-out"); }, 400);
      }
      if (location.hash) history.replaceState(history.state, "", location.pathname + location.search);
    }
    function arm() {
      if (armed) return;
      armed = true;
      EVENTS.forEach(function (type) { document.addEventListener(type, dismiss, { capture: true, passive: true }); });
    }
    function disarm() {
      armed = false;
      EVENTS.forEach(function (type) { document.removeEventListener(type, dismiss, { capture: true }); });
    }

    return {
      mark: function (card) {
        if (current && current !== card) current.classList.remove("is-target", "is-target-out");
        current = card;
        card.classList.remove("is-target-out");
        card.classList.add("is-target");
        arm();
      },
      // Called on the click that leaves for /entry/<id>. Changes nothing visible: the id goes
      // into this history entry's state and is acted on only when Back returns here.
      leaveFrom: function (card) {
        var state = Object.assign({}, history.state, { journalReturn: card.id });
        history.replaceState(state, "", location.href);
      },
    };
  }

  // --- Long cards and the entry window ---------------------------------------
  // Cards are capped in height (style.css); a capped card fades out at the bottom. Clicking a
  // card's content opens its full text in a window like About; the window's full-screen button
  // goes to /entry/:id. Links, media and selected text inside a card keep working as before.

  function initEntryWindow(inner, marker) {
    var modal = document.getElementById("entry-modal");
    if (!modal) return { close: function () {} };
    var body = modal.querySelector(".entry-modal-body");
    var title = modal.querySelector("#entry-modal-title");
    var openLink = modal.querySelector(".entry-modal-open");
    var closeButton = modal.querySelector(".entry-modal-close");
    var dateEl = modal.querySelector(".entry-modal-date");
    var source = modal.querySelector(".entry-modal-source");
    var returnFocus = null;
    var currentCard = null;
    var windowEl = modal.querySelector(".window");

    // Mark capped cards so they get the fade. Re-checked whenever a card changes size
    // (images loading, layout switches).
    var clampObserver = new ResizeObserver(function (entries) {
      entries.forEach(function (entry) {
        var el = entry.target;
        el.classList.toggle("is-clamped", el.scrollHeight > el.clientHeight + 1);
      });
    });
    function watch(root) {
      Array.prototype.forEach.call(root.querySelectorAll(".thought-content:not([data-clamp-watched])"), function (el) {
        el.setAttribute("data-clamp-watched", "");
        clampObserver.observe(el);
      });
      // On this page a card's date opens its entry page. The fragment HTML keeps "#<id>"
      // (the embed on l3on.site uses the same markup), so it is changed here only.
      Array.prototype.forEach.call(root.querySelectorAll('.thought-date a[href^="#"]'), function (a) {
        var card = a.closest(".thought-container");
        if (card && card.id) a.setAttribute("href", "/entry/" + encodeURIComponent(card.id));
      });
    }
    watch(inner);
    // New pages arrive as direct children of .content-inner.
    new MutationObserver(function () { watch(inner); }).observe(inner, { childList: true });

    function isOpen() {
      return modal.style.display === "flex";
    }

    function open(card) {
      var content = card.querySelector(".thought-content");
      if (!content) return;
      var id = card.id;
      var heading = card.querySelector(".thought-title");
      var time = card.querySelector(".thought-date time");
      var headingText = heading ? heading.textContent.trim() : "";
      var dateText = time ? time.textContent.trim() : "";

      title.textContent = headingText || dateText;
      dateEl.textContent = dateText;
      openLink.href = "/entry/" + encodeURIComponent(id);
      source.href = "https://www.are.na/block/" + encodeURIComponent(id);
      source.textContent = "are.na/block/" + id;

      body.replaceChildren();
      Array.prototype.forEach.call(content.childNodes, function (node) {
        body.appendChild(node.cloneNode(true));
      });
      body.setAttribute("data-type", card.getAttribute("data-type") || "");
      body.scrollTop = 0;

      currentCard = card;
      returnFocus = document.activeElement;
      modal.style.display = "flex";
      // Focus the window itself, not a button: no ring on the close button for mouse users,
      // and Tab still reaches the controls.
      windowEl.focus();
    }

    function close() {
      if (!isOpen()) return;
      modal.style.display = "none";
      body.replaceChildren(); // stop any playing media
      if (returnFocus && returnFocus.focus) returnFocus.focus();
    }

    function shouldOpen(event) {
      var target = event.target;
      // Interactive things inside a card do their own thing.
      if (target.closest("a, button, input, select, textarea, iframe, video, audio, summary, details, label")) return false;
      // Selecting text is not a click.
      var selection = window.getSelection();
      if (selection && !selection.isCollapsed && String(selection).trim()) return false;
      return true;
    }

    inner.addEventListener("click", function (event) {
      var content = event.target.closest(".thought-content");
      if (!content || !shouldOpen(event)) return;
      var card = content.closest(".thought-container");
      if (card) open(card);
    });

    closeButton.addEventListener("click", close);

    // Leaving for an entry page (the window's full-screen button or a card's date): mark the
    // card so Back returns to it. Modified clicks open a new tab and leave this page alone.
    function isPlainClick(event) {
      return event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
    }
    openLink.addEventListener("click", function (event) {
      if (!isPlainClick(event) || !currentCard) return;
      // Leave the window open: closing it here would show the page underneath for a moment.
      marker.leaveFrom(currentCard);
    });
    inner.addEventListener("click", function (event) {
      var link = event.target.closest('.thought-date a[href^="/entry/"]');
      if (!link || !isPlainClick(event)) return;
      var card = link.closest(".thought-container");
      if (card) marker.leaveFrom(card);
    });
    modal.addEventListener("click", function (event) {
      if (event.target === modal) close();
    });
    document.addEventListener("keydown", function (event) {
      if (event.key === "Escape" && isOpen()) close();
    });

    // Keep Tab inside the window while it is open.
    modal.addEventListener("keydown", function (event) {
      if (event.key !== "Tab") return;
      var focusable = modal.querySelectorAll("a[href], button, iframe, video, audio, [tabindex]:not([tabindex='-1'])");
      if (!focusable.length) return;
      var first = focusable[0];
      var last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    });

    return { close: close };
  }
})();
