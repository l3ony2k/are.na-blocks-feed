(function () {
  "use strict";

  const THEME_STORAGE_KEY = "theme-preference";
  const LAYOUT_STORAGE_KEY = "layout-preference";
  const COLOR_STORAGE_KEY = "color-preference";

  let activeTheme = "system";
  let activeLayout = "feed";

  // The browser's own bars follow a theme or colour set chosen here, not only the system's.
  const barMetas = [...document.querySelectorAll('meta[name="theme-color"]')];
  const barDefaults = barMetas.map((meta) => meta.content);
  const syncBrowserBars = () => {
    const plain = activeTheme === "system" && !document.documentElement.dataset.color;
    const color = plain ? "" : getComputedStyle(document.getElementById("header-bar")).backgroundColor;
    barMetas.forEach((meta, i) => { meta.content = color || barDefaults[i]; });
  };
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => syncBrowserBars());

  // Colour set: default, soft, cold or warm. Only a choice other than the default is kept.
  const applyColor = (color) => {
    const root = document.documentElement;
    if (!color || color === "default") {
      delete root.dataset.color;
      localStorage.removeItem(COLOR_STORAGE_KEY);
    } else {
      root.dataset.color = color;
      localStorage.setItem(COLOR_STORAGE_KEY, color);
    }
    document.querySelectorAll('.dropdown-item[data-set-color]').forEach((btn) => {
      btn.setAttribute("aria-checked", String(btn.getAttribute("data-set-color") === (root.dataset.color || "default")));
    });
    syncBrowserBars();
  };

  const applySettings = (theme, layout) => {
    const body = document.body;
    const htmlEl = document.documentElement;

    activeTheme = theme || "system";
    activeLayout = layout || "feed";

    // Theme Application
    body.setAttribute("data-theme", activeTheme);

    htmlEl.classList.remove("theme-light", "theme-dark");
    if (activeTheme === "light") {
      htmlEl.classList.add("theme-light");
    } else if (activeTheme === "dark") {
      htmlEl.classList.add("theme-dark");
    }

    // Layout Application
    htmlEl.classList.remove("layout-feed", "layout-wide", "layout-xwide");
    htmlEl.classList.add(`layout-${activeLayout}`);

    // Update UI Activations
    document.querySelectorAll('.dropdown-item[data-theme]').forEach(btn => {
      btn.setAttribute('aria-checked', String(btn.getAttribute('data-theme') === activeTheme));
    });

    document.querySelectorAll('.dropdown-item[data-layout]').forEach(btn => {
      btn.setAttribute('aria-checked', String(btn.getAttribute('data-layout') === activeLayout));
    });
    syncBrowserBars();

    // Save preferences
    if (activeTheme === "system") {
      localStorage.removeItem(THEME_STORAGE_KEY);
    } else {
      localStorage.setItem(THEME_STORAGE_KEY, activeTheme);
    }

    if (activeLayout === "feed") {
      localStorage.removeItem(LAYOUT_STORAGE_KEY);
    } else {
      localStorage.setItem(LAYOUT_STORAGE_KEY, activeLayout);
    }

    // The column width changes in one step (no transition), so masonry can lay out right away
    // instead of waiting for an animation and then jumping.
    // app.js (on /all) re-lays out the feed.
    document.dispatchEvent(new CustomEvent("journal:layout"));
  };

  const initializeDropdowns = () => {
    const dropdowns = document.querySelectorAll(".dropdown");
    const toggles = document.querySelectorAll(".footer-button");

    // Close all open dropdowns
    const closeAll = () => {
      document.querySelectorAll(".dropdown-menu.open").forEach(menu => {
        menu.classList.remove("open");
        const toggle = menu.parentElement.querySelector('.footer-button');
        if (toggle) {
          toggle.classList.remove("open");
          toggle.setAttribute("aria-expanded", "false");
        }
      });
    };

    // Toggle click handlers
    toggles.forEach(toggle => {
      toggle.addEventListener("click", (e) => {
        e.stopPropagation();
        const menu = toggle.nextElementSibling;
        const isOpen = menu.classList.contains("open");

        closeAll();

        if (!isOpen) {
          menu.classList.add("open");
          toggle.classList.add("open");
          toggle.setAttribute("aria-expanded", "true");
        }
      });
    });

    // Item click handlers
    document.querySelectorAll('.dropdown-item').forEach(item => {
      item.addEventListener("click", (e) => {
        // Filter items (/all) are a checklist handled by app.js. The menu stays open for them, and
        // for themes and colours: one may want to look at a few.
        if (!item.hasAttribute('data-layout')) e.stopPropagation();
        if (item.hasAttribute('data-filter')) return;

        const colorVal = item.getAttribute('data-set-color');
        if (colorVal) {
          applyColor(colorVal);
          return;
        }

        // Theme and Layout Actions
        const themeVal = item.getAttribute('data-theme');
        if (themeVal) {
          applySettings(themeVal, activeLayout);
          return;
        }

        const layoutVal = item.getAttribute('data-layout');
        if (layoutVal) {
          applySettings(activeTheme, layoutVal);
        }

        closeAll();
      });
    });

    // Outer click to close
    document.addEventListener("click", () => closeAll());
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") closeAll();
    });
  };

  const initializeModal = () => {
    const aboutButton = document.getElementById("about-button");
    const aboutModal = document.getElementById("about-modal");
    const modalClose = document.querySelector(".modal-close");

    if (!aboutButton || !aboutModal || !modalClose) {
      return;
    }

    const isModalOpen = () => aboutModal.style.display === "flex";

    const closeModal = () => {
      aboutModal.style.display = "none";
      aboutButton.focus();
    };

    aboutButton.addEventListener("click", () => {
      aboutModal.style.display = "flex";
      // Focus the window, not the close button (no ring for mouse users; Tab reaches it).
      aboutModal.querySelector(".window").focus();
    });

    // Keep Tab inside the dialog while it is open.
    aboutModal.addEventListener("keydown", (event) => {
      if (event.key !== "Tab") return;
      const focusable = aboutModal.querySelectorAll("a[href], button");
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    });

    modalClose.addEventListener("click", closeModal);

    aboutModal.addEventListener("click", (event) => {
      if (event.target === aboutModal) {
        closeModal();
      }
    });

    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && isModalOpen()) {
        closeModal();
      }
    });
  };

  document.addEventListener("DOMContentLoaded", () => {
    const initialTheme = localStorage.getItem(THEME_STORAGE_KEY) || "system";
    const initialLayout = localStorage.getItem(LAYOUT_STORAGE_KEY) || "feed";
    applySettings(initialTheme, initialLayout);
    applyColor(localStorage.getItem(COLOR_STORAGE_KEY));

    initializeDropdowns();
    initializeModal();

  });

})();
