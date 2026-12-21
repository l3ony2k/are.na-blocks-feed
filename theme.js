(function () {
  "use strict";

  const THEME_STORAGE_KEY = "theme-preference";
  const LAYOUT_STORAGE_KEY = "layout-preference";

  let activeTheme = "system";
  let activeLayout = "feed";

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
    document.querySelectorAll('[data-theme]').forEach(btn => {
      if (btn.getAttribute('data-theme') === activeTheme) {
        btn.classList.add('active');
      } else {
        btn.classList.remove('active');
      }
    });

    document.querySelectorAll('[data-layout]').forEach(btn => {
      if (btn.getAttribute('data-layout') === activeLayout) {
        btn.classList.add('active');
      } else {
        btn.classList.remove('active');
      }
    });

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
        // Filter actions
        // Filter items (/all) are a checklist handled by app.js; the menu stays open.
        if (item.hasAttribute('data-filter')) {
          e.stopPropagation();
          return;
        }

        // Theme and Layout Actions
        const themeVal = item.getAttribute('data-theme');
        if (themeVal) {
          applySettings(themeVal, activeLayout);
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

    initializeDropdowns();
    initializeModal();

  });

})();
