(function () {
  "use strict";

  const THEMES = ["system", "light", "dark"];
  const LAYOUTS = ["feed", "wide", "xwide"];
  const THEME_STORAGE_KEY = "theme-preference";
  const LAYOUT_STORAGE_KEY = "layout-preference";

  let activeFilter = "all";
  let activeTheme = "system";
  let activeLayout = "feed";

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
    const contentArea = document.getElementById("content-area");
    if (contentArea) contentArea.addEventListener("scroll", hideActiveTooltip, { passive: true });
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

  const applyFilter = () => {
    // Rely completely on robust CSS selectors for filtering dynamically loaded blocks
    document.documentElement.setAttribute('data-active-filter', activeFilter);

    // Update active state in UI
    const filterToggle = document.getElementById('filter-toggle');
    document.querySelectorAll('[data-filter]').forEach(btn => {
      if (btn.getAttribute('data-filter') === activeFilter) {
        btn.classList.add('active');
        if (filterToggle) filterToggle.textContent = activeFilter === 'all' ? 'Filter' : btn.textContent;
      } else {
        btn.classList.remove('active');
      }
    });

    let visibleCount = 0;
    document.querySelectorAll('.thought-container').forEach(el => {
      if (activeFilter === 'all' || el.getAttribute('data-type') === activeFilter) {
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
      const empty = activeFilter !== 'all' && visibleCount === 0;
      emptyState.hidden = !empty;
      if (empty) {
        const activeButton = document.querySelector(`[data-filter="${activeFilter}"]`);
        const label = activeButton ? activeButton.textContent.toLowerCase() : activeFilter;
        document.getElementById('filter-empty-text').textContent = `No ${label} entries yet`;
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
    if (typeof window.syncThoughtLayout === "function") {
      window.syncThoughtLayout();
    }
    applyFilter();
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
        const filterVal = item.getAttribute('data-filter');
        if (filterVal) {
          activeFilter = filterVal;
          applyFilter();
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
      modalClose.focus();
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

  const initializeThoughtEnhancements = () => {
    setupTooltips();
    applyFilter();
  };

  document.addEventListener("DOMContentLoaded", () => {
    const initialTheme = localStorage.getItem(THEME_STORAGE_KEY) || "system";
    const initialLayout = localStorage.getItem(LAYOUT_STORAGE_KEY) || "feed";
    applySettings(initialTheme, initialLayout);

    initializeDropdowns();
    initializeModal();
    setupTooltipGlobals();

    const showAll = document.getElementById("filter-show-all");
    if (showAll) {
      showAll.addEventListener("click", () => {
        activeFilter = "all";
        applyFilter();
      });
    }
    initializeThoughtEnhancements();
  });

  window.initializeThoughtEnhancements = initializeThoughtEnhancements;
})();
