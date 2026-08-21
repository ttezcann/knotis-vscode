(function () {
  function activeTheme() {
    const scheme = document.body?.getAttribute("data-md-color-scheme") || "default";
    return scheme === "slate" ? "dark" : "default";
  }

  function disableAutoStart() {
    if (typeof mermaid === "undefined" || typeof mermaid.initialize !== "function") {
      return false;
    }
    try {
      mermaid.initialize({ startOnLoad: false, theme: activeTheme() });
    } catch (_) {}
    return true;
  }

  if (!disableAutoStart()) {
    // Poll gently until the mermaid bundle finishes loading (a 0ms interval
    // here was a busy-loop on the webview thread during startup).
    let attempts = 0;
    const timer = window.setInterval(function () {
      attempts += 1;
      if (disableAutoStart() || attempts > 100) {
        window.clearInterval(timer);
      }
    }, 50);
    window.setTimeout(function () {
      window.clearInterval(timer);
    }, 5000);
  }

  function ensureMermaidRendered() {
    const api = window.KnotisMermaid;
    const root =
      document.querySelector(".md-content__inner") ||
      document.querySelector("article.md-typeset") ||
      document.querySelector("article") ||
      document.querySelector(".md-content");
    if (!api || !root || typeof api.ensureReady !== "function") {
      return;
    }
    api.ensureReady(root).catch(function () {});
  }

  document.addEventListener("DOMContentLoaded", function () {
    window.setTimeout(ensureMermaidRendered, 0);
  });

  window.addEventListener("load", function () {
    window.setTimeout(ensureMermaidRendered, 0);
  });
})();
