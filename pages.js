(function () {
  "use strict";

  // Standalone pages (/, /entry/:id, /calendar). Without this script the calendar still works
  // through :target; with it, picking a day doesn't jump the page and the cell stays marked.

  // Graphs: d3-force and graph.js (~37KB) load only when a graph comes within 200px of view.
  // The Worker lists their URLs in <meta name="lazy-scripts">; the static SVG shows meanwhile.
  function loadGraphScriptsWhenNear() {
    var meta = document.querySelector('meta[name="lazy-scripts"]');
    var graphs = document.querySelectorAll(".graph");
    if (!meta || !graphs.length) return;
    var urls = meta.getAttribute("content").split(" ");
    function load() {
      // In order: graph.js needs d3.
      urls.reduce(function (ready, src) {
        return ready.then(function () {
          return new Promise(function (resolve, reject) {
            var script = document.createElement("script");
            script.src = src;
            script.onload = resolve;
            script.onerror = reject;
            document.head.appendChild(script);
          });
        });
      }, Promise.resolve()).catch(function () {});
    }
    if (!("IntersectionObserver" in window)) return load();
    var observer = new IntersectionObserver(function (entries) {
      if (!entries.some(function (e) { return e.isIntersecting; })) return;
      observer.disconnect();
      load();
    }, { rootMargin: "200px 0px" });
    Array.prototype.forEach.call(graphs, function (g) { observer.observe(g); });
  }

  document.addEventListener("DOMContentLoaded", function () {
    loadGraphScriptsWhenNear();

    // On narrow screens a heatmap scrolls sideways: start at its recent end, not in January.
    Array.prototype.forEach.call(document.querySelectorAll(".heatmap-card"), function (card) {
      card.scrollLeft = card.scrollWidth;
    });

    var panels = document.querySelector(".day-panels");
    if (!panels) return;

    function select(date, scroll) {
      var panel = document.getElementById("d-" + date);
      if (!panel) return false;

      panels.classList.add("has-selection");
      Array.prototype.forEach.call(panels.querySelectorAll(".day-panel.is-selected"), function (el) {
        el.classList.remove("is-selected");
      });
      panel.classList.add("is-selected");

      Array.prototype.forEach.call(document.querySelectorAll(".hm-cell.is-selected"), function (el) {
        el.classList.remove("is-selected");
      });
      Array.prototype.forEach.call(document.querySelectorAll('.hm-cell[data-day="' + date + '"]'), function (el) {
        el.classList.add("is-selected");
      });

      // Mark the same day's entries in the global graph (graph.js), if it is on the page.
      var ids = Array.prototype.map.call(panel.querySelectorAll('a[href^="/entry/"]'), function (link) {
        return link.getAttribute("href").slice(7);
      });
      document.dispatchEvent(new CustomEvent("journal:day", { detail: { ids: ids } }));

      if (scroll) panel.scrollIntoView({ block: "nearest", behavior: "smooth" });
      return true;
    }

    document.addEventListener("click", function (event) {
      var cell = event.target.closest ? event.target.closest(".hm-cell[data-day]") : null;
      if (!cell) return;
      var date = cell.getAttribute("data-day");
      if (select(date, true)) {
        event.preventDefault();
        history.replaceState(null, "", "#d-" + date);
      }
    });

    var hash = location.hash.match(/^#d-(\d{4}-\d{2}-\d{2})$/);
    var initial = hash ? hash[1] : null;
    if (!initial) {
      var fallback = panels.querySelector(".day-panel.is-default");
      initial = fallback ? fallback.id.slice(2) : null;
    }
    if (initial) select(initial, !!hash);
  });
})();
