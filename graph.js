(function () {
  "use strict";

  // Related-entry graphs (see src/graph.ts).
  // Local graph (entry page): the Worker already drew it; here nodes drift out from the centre into
  // those positions, can be dragged, and spring back when let go.
  // Global graph (calendar): the Worker sends data only; it is laid out live here.
  // Hovering a node highlights it, its neighbours and their links.

  var SVG_NS = "http://www.w3.org/2000/svg";
  var reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  function svgPoint(svg, event) {
    var m = svg.getScreenCTM();
    if (!m) return { x: 0, y: 0 };
    var p = new DOMPoint(event.clientX, event.clientY).matrixTransform(m.inverse());
    return { x: p.x, y: p.y };
  }

  function readData(figure) {
    var el = figure.querySelector(".graph-data");
    try {
      return el ? JSON.parse(el.textContent) : null;
    } catch (e) {
      return null;
    }
  }

  function setup(figure, nodes, links, sim, growDots, getBase) {
    var svg = figure.querySelector("svg");
    var nodeEls = nodes.map(function (n) { return n.el; });
    var neighbours = nodes.map(function () { return []; });
    links.forEach(function (l) {
      neighbours[l.source.index].push(l);
      neighbours[l.target.index].push(l);
    });

    function draw() {
      for (var i = 0; i < nodes.length; i++) {
        var n = nodes[i];
        n.el.setAttribute("transform", "translate(" + n.x.toFixed(1) + " " + n.y.toFixed(1) + ")");
      }
      for (var j = 0; j < links.length; j++) {
        var l = links[j];
        l.el.setAttribute("x1", l.source.x.toFixed(1));
        l.el.setAttribute("y1", l.source.y.toFixed(1));
        l.el.setAttribute("x2", l.target.x.toFixed(1));
        l.el.setAttribute("y2", l.target.y.toFixed(1));
      }
    }

    // --- Hover highlight ---
    var hot = null;
    function highlight(node) {
      if (hot === node) return;
      figure.querySelectorAll(".is-hot").forEach(function (el) { el.classList.remove("is-hot", "is-focus"); });
      if (hot && hot.card) hot.card.classList.remove("is-linked");
      hot = node;
      figure.classList.toggle("is-hovering", !!node);
      if (!node) return;
      if (node.card) node.card.classList.add("is-linked");
      // Draw it last so its label sits above the other dots.
      if (node.el.nextSibling) node.el.parentNode.appendChild(node.el);
      node.el.classList.add("is-hot", "is-focus"); // is-focus shows its title, also when its card is hovered
      neighbours[node.index].forEach(function (l) {
        l.el.classList.add("is-hot");
        (l.source === node ? l.target : l.source).el.classList.add("is-hot");
      });
    }

    // --- The cards listed with the graph light their dot, and the dot lights its card ---
    var section = figure.closest(".page-section");
    if (section) {
      var byHref = {};
      nodes.forEach(function (n) { byHref[n.el.getAttribute("href")] = n; });
      section.querySelectorAll('a.entry-row[href^="/entry/"]').forEach(function (card) {
        if (figure.contains(card)) return;
        var node = byHref[card.getAttribute("href")];
        if (!node) return;
        node.card = card;
        card.addEventListener("pointerenter", function () { if (!drag) highlight(node); });
        card.addEventListener("pointerleave", function () { if (!drag && hot === node) highlight(null); });
        card.addEventListener("focus", function () { highlight(node); });
        card.addEventListener("blur", function () { if (hot === node) highlight(null); });
      });
    }

    // --- Drag (a click without movement still follows the link) ---
    var drag = null;
    var dragEndedAt = 0;
    nodeEls.forEach(function (el, i) {
      var node = nodes[i];
      el.addEventListener("dragstart", function (e) { e.preventDefault(); });
      // A click that comes right after a drag (if the browser sends one) must not navigate.
      el.addEventListener("click", function (e) {
        if (Date.now() - dragEndedAt < 300) e.preventDefault();
      });
      el.addEventListener("pointerenter", function () { if (!drag) highlight(node); });
      el.addEventListener("pointerleave", function () { if (!drag) highlight(null); });
      el.addEventListener("focus", function () { highlight(node); });
      el.addEventListener("blur", function () { highlight(null); });
      el.addEventListener("pointerdown", function (e) {
        if (e.button !== 0) return;
        // Stops the browser's own link drag, which would swallow the pointer moves.
        // A plain click still fires and follows the link.
        e.preventDefault();
        var p = svgPoint(svg, e);
        drag = { node: node, id: e.pointerId, x: p.x, y: p.y, moved: false };
        el.setPointerCapture(e.pointerId);
      });
      el.addEventListener("pointermove", function (e) {
        if (!drag || drag.id !== e.pointerId) return;
        var p = svgPoint(svg, e);
        if (!drag.moved && Math.hypot(p.x - drag.x, p.y - drag.y) < 4) return;
        if (!drag.moved) {
          drag.moved = true;
          figure.classList.add("is-dragging");
          highlight(node);
          sim.alphaTarget(0.3).restart();
        }
        node.fx = p.x;
        node.fy = p.y;
      });
      function end(e) {
        if (!drag || drag.id !== e.pointerId) return;
        if (drag.moved) {
          dragEndedAt = Date.now();
          node.fx = node.pinX;
          node.fy = node.pinY;
          sim.alphaTarget(0);
          figure.classList.remove("is-dragging");
        }
        drag = null;
        if (!el.matches(":hover")) highlight(null);
      }
      el.addEventListener("pointerup", end);
      el.addEventListener("pointercancel", end);
    });

    // Graphs are drawn for an 800px-wide figure. When the figure is narrower (phones), the
    // whole drawing shrinks; scale dots and labels back up so they keep their on-screen size.
    figure.classList.add("is-live");
    var circles = nodes.map(function (n) { return n.el.querySelector("circle"); });
    var labels = nodes.map(function (n) { return n.el.querySelector(".g-label"); });
    nodes.forEach(function (n, i) { if (!n.baseR) n.baseR = Number(circles[i].getAttribute("r")) || 4; });
    function rescale() {
      var width = svg.getBoundingClientRect().width;
      if (!width) return;
      var k = Math.max(1, 800 / width);
      var vbw = svg.viewBox.baseVal.width;
      var zoom = vbw / 800; // view box units per drawing unit
      var base = getBase ? getBase(false) : null;
      var zoomed = base ? vbw / base.w : 1; // < 1 when the reader has zoomed in
      svg.style.fontSize = (12 * k * zoom).toFixed(2) + "px";
      for (var i = 0; i < circles.length; i++) {
        // Dots grow less than labels, or a phone-sized global graph turns into one blob.
        // Zooming in spreads the dots apart but keeps their on-screen size.
        var r = nodes[i].baseR * (growDots ? Math.sqrt(k) : 1) * zoomed;
        circles[i].setAttribute("r", r.toFixed(1));
        // Label sits about 6 screen pixels above its dot.
        if (labels[i]) labels[i].setAttribute("y", (-(r + 6 * k * zoom)).toFixed(1));
      }
    }
    rescale();
    if (window.ResizeObserver) new ResizeObserver(rescale).observe(svg);

    // --- Zoom and pan ---
    // Pinch on a trackpad or ⌘/Ctrl + wheel, two-finger pinch on touch screens, + − 0 keys or
    // the buttons. A plain wheel still scrolls the page. Drag the background to pan when zoomed.
    var MAX_ZOOM = 8;
    function view() {
      var b = svg.viewBox.baseVal;
      return { x: b.x, y: b.y, w: b.width, h: b.height };
    }
    function setView(v) {
      var base = getBase(true);
      var w = Math.min(base.w, Math.max(base.w / MAX_ZOOM, v.w));
      var h = (w * base.h) / base.w;
      var x = Math.min(Math.max(v.x, base.x), base.x + base.w - w);
      var y = Math.min(Math.max(v.y, base.y), base.y + base.h - h);
      svg.setAttribute("viewBox", [x, y, w, h].map(function (n) { return n.toFixed(2); }).join(" "));
      figure.classList.toggle("is-zoomed", w < base.w - 0.01);
      rescale();
    }
    function zoomAt(factor, px, py) {
      var v = view();
      var w = v.w / factor;
      var f = w / v.w;
      setView({ x: px - (px - v.x) * f, y: py - (py - v.y) * f, w: w, h: v.h * f });
    }
    function zoomCentre(factor) {
      var v = view();
      zoomAt(factor, v.x + v.w / 2, v.y + v.h / 2);
    }
    function resetView() {
      setView(getBase(true));
    }

    svg.addEventListener("wheel", function (e) {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      var p = svgPoint(svg, e);
      // Same rates as d3-zoom: a trackpad pinch arrives as small ctrl+wheel deltas.
      var rate = (e.deltaMode === 1 ? 0.05 : e.deltaMode ? 1 : 0.002) * (e.ctrlKey ? 10 : 1);
      zoomAt(Math.pow(2, -e.deltaY * rate), p.x, p.y);
    }, { passive: false });

    // Safari's trackpad pinch
    var gestureStart = null;
    svg.addEventListener("gesturestart", function (e) { e.preventDefault(); gestureStart = view(); });
    svg.addEventListener("gesturechange", function (e) {
      if (!gestureStart) return;
      e.preventDefault();
      var v = view();
      var p = svgPoint(svg, e);
      zoomAt(v.w / (gestureStart.w / e.scale), p.x, p.y);
    });
    svg.addEventListener("gestureend", function () { gestureStart = null; });

    // Pan with one pointer on the background; pinch with two touches anywhere on the graph.
    var touches = new Map();
    var pan = null;
    var pinch = null;
    function pinchState() {
      var pts = Array.from(touches.values());
      return {
        d: Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y),
        cx: (pts[0].x + pts[1].x) / 2,
        cy: (pts[0].y + pts[1].y) / 2,
      };
    }
    svg.addEventListener("pointerdown", function (e) {
      if (e.pointerType === "touch") {
        touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (touches.size === 2) {
          // A second finger turns any node drag into a pinch.
          if (drag) {
            drag.node.fx = drag.node.pinX;
            drag.node.fy = drag.node.pinY;
            drag = null;
            sim.alphaTarget(0);
            figure.classList.remove("is-dragging");
          }
          pinch = { start: pinchState(), view: view() };
        }
        return;
      }
      if (e.button !== 0 || e.target.closest(".g-node") || !figure.classList.contains("is-zoomed")) return;
      e.preventDefault();
      pan = { id: e.pointerId, x: e.clientX, y: e.clientY, view: view() };
      svg.setPointerCapture(e.pointerId);
      figure.classList.add("is-panning");
    });
    svg.addEventListener("pointermove", function (e) {
      if (touches.has(e.pointerId)) {
        touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (pinch && touches.size === 2) {
          var now = pinchState();
          var rect = svg.getBoundingClientRect();
          var v0 = pinch.view;
          var w = (v0.w * pinch.start.d) / Math.max(now.d, 1);
          var scale = v0.w / rect.width; // view units per screen pixel, at the start
          // Keep the point under the fingers' midpoint under it, and follow the midpoint.
          var ax = v0.x + (pinch.start.cx - rect.left) * scale;
          var ay = v0.y + (pinch.start.cy - rect.top) * scale;
          var f = w / v0.w;
          setView({
            x: ax - (now.cx - rect.left) * scale * f,
            y: ay - (now.cy - rect.top) * scale * f,
            w: w,
            h: v0.h * f,
          });
        }
        return;
      }
      if (!pan || pan.id !== e.pointerId) return;
      var r = svg.getBoundingClientRect();
      var s = pan.view.w / r.width;
      setView({ x: pan.view.x - (e.clientX - pan.x) * s, y: pan.view.y - (e.clientY - pan.y) * s, w: pan.view.w, h: pan.view.h });
    });
    function endPointer(e) {
      if (touches.delete(e.pointerId) && touches.size < 2) pinch = null;
      if (pan && pan.id === e.pointerId) {
        pan = null;
        figure.classList.remove("is-panning");
      }
    }
    svg.addEventListener("pointerup", endPointer);
    svg.addEventListener("pointercancel", endPointer);

    // Keys work while the graph has focus or the pointer is over it.
    if (!figure.hasAttribute("tabindex")) figure.setAttribute("tabindex", "0");
    document.addEventListener("keydown", function (e) {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (!figure.contains(document.activeElement) && !figure.matches(":hover")) return;
      if (e.key === "+" || e.key === "=") zoomCentre(1.4);
      else if (e.key === "-" || e.key === "_") zoomCentre(1 / 1.4);
      else if (e.key === "0") resetView();
      else return;
      e.preventDefault();
    });

    var controls = document.createElement("div");
    controls.className = "graph-controls";
    [
      ["+", "Zoom in", function () { zoomCentre(1.4); }],
      ["−", "Zoom out", function () { zoomCentre(1 / 1.4); }],
      ["0", "Reset zoom", resetView],
    ].forEach(function (b) {
      var button = document.createElement("button");
      button.type = "button";
      button.className = "graph-control";
      button.textContent = b[0];
      button.setAttribute("aria-label", b[1]);
      button.title = b[1];
      button.addEventListener("click", b[2]);
      controls.appendChild(button);
    });
    figure.appendChild(controls);

    sim.on("tick.draw", draw);
    return { draw: draw, rescale: rescale };
  }

  // --- Local graph -------------------------------------------------------------

  function initLocal(figure) {
    var data = readData(figure);
    var svg = figure.querySelector("svg");
    if (!data || !svg) return;
    var vb = svg.viewBox.baseVal;
    var cx = vb.width / 2;
    var cy = vb.height / 2;

    var nodes = Array.prototype.map.call(figure.querySelectorAll(".g-node"), function (el) {
      var m = /translate\(([-\d.]+)[ ,]([-\d.]+)\)/.exec(el.getAttribute("transform")) || [0, cx, cy];
      var hx = Number(m[1]);
      var hy = Number(m[2]);
      var centre = el.classList.contains("d0");
      return {
        el: el,
        homeX: hx,
        homeY: hy,
        // Start pulled in towards the centre, then drift out to where the Worker put them.
        x: reduceMotion || centre ? hx : cx + (hx - cx) * 0.6,
        y: reduceMotion || centre ? hy : cy + (hy - cy) * 0.6,
        pinX: centre ? hx : null,
        pinY: centre ? hy : null,
        fx: centre ? hx : null,
        fy: centre ? hy : null,
      };
    });
    var lineEls = figure.querySelectorAll(".g-edge");
    var links = data.edges.map(function (e, i) {
      var a = nodes[e[0]];
      var b = nodes[e[1]];
      return { source: e[0], target: e[1], el: lineEls[i], length: Math.hypot(a.homeX - b.homeX, a.homeY - b.homeY) };
    });

    var sim = d3
      .forceSimulation(nodes)
      .force("link", d3.forceLink(links).distance(function (l) { return l.length; }).strength(0.2))
      // Each node is held to its own spot, so the picture at rest is the Worker's picture.
      .force("x", d3.forceX(function (n) { return n.homeX; }).strength(0.12))
      .force("y", d3.forceY(function (n) { return n.homeY; }).strength(0.12))
      .force("charge", d3.forceManyBody().strength(-20).distanceMax(60))
      .alpha(reduceMotion ? 0 : 0.6)
      .alphaDecay(0.04);

    // The entry's own label is always shown: draw that node last so no dot covers it.
    var centre = figure.querySelector(".g-node.d0");
    if (centre && centre.nextSibling) centre.parentNode.appendChild(centre);

    var home = { x: 0, y: 0, w: vb.width, h: vb.height };
    var g = setup(figure, nodes, links, sim, true, function () { return home; });
    g.draw();
    if (reduceMotion) sim.stop();
  }

  // --- Global graph ------------------------------------------------------------

  function initGlobal(figure) {
    var data = readData(figure);
    var svg = figure.querySelector("svg");
    if (!data || !svg) return;
    var vb = svg.viewBox.baseVal;
    var W = vb.width;
    var H = vb.height;
    var edgeLayer = svg.querySelector(".g-edges");
    var nodeLayer = svg.querySelector(".g-nodes");

    var degree = data.nodes.map(function () { return 0; });
    data.edges.forEach(function (e) { degree[e[0]]++; degree[e[1]]++; });

    var nodes = data.nodes.map(function (n, i) {
      var a = document.createElementNS(SVG_NS, "a");
      a.setAttribute("class", "g-node");
      a.setAttribute("href", "/entry/" + n[0]);
      var title = document.createElementNS(SVG_NS, "title");
      title.textContent = n[2] + " " + n[1];
      var r = 2.5 + Math.sqrt(degree[i]) * 0.9;
      var circle = document.createElementNS(SVG_NS, "circle");
      circle.setAttribute("r", r.toFixed(1));
      var label = document.createElementNS(SVG_NS, "text");
      label.setAttribute("class", "g-label");
      label.setAttribute("y", (-r - 5).toFixed(1));
      label.textContent = n[1];
      a.appendChild(title);
      a.appendChild(circle);
      a.appendChild(label);
      nodeLayer.appendChild(a);
      return { el: a, id: n[0], r: r, baseR: r, pinX: null, pinY: null };
    });
    var links = data.edges.map(function (e) {
      var line = document.createElementNS(SVG_NS, "line");
      line.setAttribute("class", "g-edge");
      line.style.setProperty("--s", e[2]);
      edgeLayer.appendChild(line);
      return { source: e[0], target: e[1], s: e[2], el: line };
    });

    var sim = d3
      .forceSimulation(nodes)
      .force("link", d3.forceLink(links).distance(function (l) { return 25 + (1 - l.s) * 70; }).strength(0.4))
      .force("charge", d3.forceManyBody().strength(-60).distanceMax(400))
      .force("x", d3.forceX(W / 2).strength(0.04))
      .force("y", d3.forceY(H / 2).strength(0.05))
      .force("collide", d3.forceCollide(function (n) { return n.r + 2; }));

    // While the layout settles, the view zooms to fit it; after that the frame stays put
    // (dragging is kept inside it) and labels keep the same on-screen size.
    var frame = null;
    function fit() {
      var x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      nodes.forEach(function (n) {
        x0 = Math.min(x0, n.x - n.r); y0 = Math.min(y0, n.y - n.r);
        x1 = Math.max(x1, n.x + n.r); y1 = Math.max(y1, n.y + n.r);
      });
      var pad = 24;
      var w = x1 - x0 + pad * 2;
      var h = y1 - y0 + pad * 2;
      // Keep the figure's aspect ratio: grow the short side.
      if (w / h > W / H) h = (w * H) / W; else w = (h * W) / H;
      var cx = (x0 + x1) / 2;
      var cy = (y0 + y1) / 2;
      svg.setAttribute("viewBox", [cx - w / 2, cy - h / 2, w, h].map(function (v) { return v.toFixed(1); }).join(" "));
      if (g) g.rescale();
      return { x: cx - w / 2, y: cy - h / 2, w: w, h: h };
    }
    sim.on("tick.fit", function () {
      if (frame) {
        for (var i = 0; i < nodes.length; i++) {
          var n = nodes[i];
          var m = n.r + 2;
          n.x = Math.min(Math.max(n.x, frame.x + m), frame.x + frame.w - m);
          n.y = Math.min(Math.max(n.y, frame.y + m), frame.y + frame.h - m);
        }
        return;
      }
      var f = fit();
      if (sim.alpha() < 0.05) frame = f;
    });

    // Dots keep their size on phones (the global graph is crowded enough); labels still grow.
    // Zooming is relative to the fitted frame; zooming before the layout settles freezes it.
    var g = setup(figure, nodes, links, sim, false, function (freeze) {
      if (!frame && freeze) {
        var b = svg.viewBox.baseVal;
        frame = { x: b.x, y: b.y, w: b.width, h: b.height };
      }
      return frame || { x: 0, y: 0, w: svg.viewBox.baseVal.width, h: svg.viewBox.baseVal.height };
    });
    // Settle the layout before showing it, a few milliseconds at a time: animating 150 dots
    // and 600 lines into place redraws the whole picture every frame, which stalls phones.
    // sim.tick() fires no tick events, so nothing is drawn until it is done; then it fades in.
    sim.stop();
    (function settle() {
      var started = performance.now();
      while (sim.alpha() > sim.alphaMin()) {
        sim.tick();
        if (performance.now() - started > 8) return setTimeout(settle, 0);
      }
      frame = fit();
      g.draw();
      figure.classList.add("is-settled");
    })();

    // Days picked in the calendar light up here.
    var byId = {};
    nodes.forEach(function (n) { byId[n.id] = n; });
    function pick(ids) {
      figure.querySelectorAll(".is-picked").forEach(function (el) { el.classList.remove("is-picked"); });
      (ids || []).forEach(function (id) { if (byId[id]) byId[id].el.classList.add("is-picked"); });
    }
    document.addEventListener("journal:day", function (e) { pick(e.detail && e.detail.ids); });
    // A day may already be picked: this script loads only when the graph comes near the screen.
    var picked = document.querySelector(".day-panel.is-selected");
    if (picked) {
      pick(Array.prototype.map.call(picked.querySelectorAll('a[href^="/entry/"]'), function (a) {
        return a.getAttribute("href").slice(7);
      }));
    }
  }

  // pages.js loads this (after d3-force) when a graph comes near the screen.
  function init() {
    if (typeof d3 === "undefined" || !d3.forceSimulation) return;
    document.querySelectorAll(".graph-local").forEach(initLocal);
    document.querySelectorAll(".graph-global").forEach(initGlobal);
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
