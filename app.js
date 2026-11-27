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

    function isMasonryLayout() {
      return !document.documentElement.classList.contains("layout-feed");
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

      if (!msnry && typeof Masonry !== "undefined") {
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

          if (typeof window.initializeThoughtEnhancements === "function") {
            window.initializeThoughtEnhancements(); // tooltips + current filter
          }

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

    function revealHashTarget() {
      var targetId = window.location.hash ? decodeURIComponent(window.location.hash.slice(1)) : "";
      if (!targetId) return;

      (function step() {
        var block = document.getElementById(targetId);
        if (block) {
          block.scrollIntoView({ behavior: "smooth", block: "start" });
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
    window.syncThoughtLayout = syncLayoutEngine;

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
        { root: contentArea, rootMargin: PREFETCH_MARGIN + "px", threshold: 0 }
      );
      observer.observe(sentinel);
    }

    revealHashTarget();
    window.addEventListener("hashchange", revealHashTarget);
  });
})();
