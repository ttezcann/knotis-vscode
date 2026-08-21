(function () {
  window.__KNOTIS_OFFLINE_PREVIEW = true;

  const paneSelector = ".wikilink-pane, .wikilink-pane-backdrop, #wikilink-pane, #graph-container";

  function blockPaneInteraction(event) {
    const target = event.target;
    if (!(target instanceof Element)) {
      return;
    }
    if (target.closest(".wikilink, .content-tag")) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
    if (target.closest(paneSelector)) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }

  document.addEventListener("click", blockPaneInteraction, true);
  document.addEventListener("keydown", blockPaneInteraction, true);

  function hidePaneChrome() {
    document.querySelectorAll(paneSelector).forEach((node) => {
      if (node instanceof HTMLElement) {
        node.style.display = "none";
      }
    });
  }

  const observer = new MutationObserver(hidePaneChrome);
  observer.observe(document.documentElement, { childList: true, subtree: true });
  hidePaneChrome();

  const copyButtonSelector = [
    ".md-code__button[data-md-type='copy']",
    "[data-md-type='copy']",
    ".md-clipboard",
    "button[aria-label='Copy to clipboard']",
    "button[title='Copy to clipboard']",
  ].join(",");

  function codeBlockContainerFor(node) {
    if (!(node instanceof Element)) {
      return undefined;
    }
    const pre = node.matches("pre") ? node : node.closest("pre");
    if (!pre) {
      return undefined;
    }
    return pre.closest(".highlight") || pre;
  }

  function visibleCopyButtons(container) {
    return Array.from(container.querySelectorAll(copyButtonSelector))
      .filter((button) => button instanceof HTMLElement)
      .filter((button) => button.offsetParent !== null || button.getClientRects().length > 0);
  }

  function dedupeCodeCopyButtons() {
    document
      .querySelectorAll(".md-code__button[data-knotis-offline-copy='true']")
      .forEach((button) => {
        if (button.childNodes.length > 0) {
          button.replaceChildren();
        }
      });

    const containers = new Set();
    document.querySelectorAll(".md-typeset pre, .md-typeset pre > code, .md-typeset .highlight").forEach((node) => {
      const container = codeBlockContainerFor(node) || (node.matches?.(".highlight") ? node : undefined);
      if (container instanceof HTMLElement) {
        containers.add(container);
      }
    });

    containers.forEach((container) => {
      const buttons = visibleCopyButtons(container);
      if (buttons.length === 0) {
        const code = container.querySelector("pre > code");
        if (!code) {
          return;
        }
        const button = document.createElement("button");
        button.type = "button";
        button.className = "md-code__button";
        button.setAttribute("data-md-type", "copy");
        button.setAttribute("data-knotis-offline-copy", "true");
        button.setAttribute("aria-label", "Copy to clipboard");
        button.title = "Copy to clipboard";
        button.addEventListener("click", () => {
          const text = code.innerText || code.textContent || "";
          void navigator.clipboard?.writeText(text);
        });
        container.insertBefore(button, container.firstChild);
        return;
      }
      if (buttons.length <= 1) {
        return;
      }
      buttons.slice(1).forEach((button) => button.remove());
    });
  }

  const copyButtonObserver = new MutationObserver(() => {
    window.requestAnimationFrame(dedupeCodeCopyButtons);
  });
  copyButtonObserver.observe(document.documentElement, { childList: true, subtree: true });

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", dedupeCodeCopyButtons, { once: true });
  } else {
    dedupeCodeCopyButtons();
  }
  window.setTimeout(dedupeCodeCopyButtons, 250);
  window.setTimeout(dedupeCodeCopyButtons, 1000);
})();
