(() => {
  "use strict";
  const timers = new WeakMap();
  document.addEventListener("click", async event => {
    const tab = event.target.closest("[data-command-tab]");
    if (tab) {
      const group = tab.closest("[data-command-switcher]");
      group.querySelectorAll("[data-command-tab]").forEach(item => item.setAttribute("aria-pressed", String(item === tab)));
      group.querySelectorAll("[data-command-panel]").forEach(panel => { panel.hidden = panel.id !== tab.getAttribute("aria-controls"); });
      return;
    }
    const button = event.target.closest("[data-copy-target], [data-copy-value]");
    if (!button) return;
    const source = button.dataset.copyTarget ? document.getElementById(button.dataset.copyTarget) : null;
    const text = button.dataset.copyValue ?? source?.value ?? source?.textContent.trim();
    if (text === undefined) return;
    const scope = button.closest("[data-copy-scope]") || button.parentElement;
    const status = scope.querySelector("[data-copy-status]");
    const icon = button.dataset.copyIcon !== undefined;
    const label = button.dataset.copyLabel ||= icon ? button.getAttribute("aria-label") : button.textContent;
    const feedback = copied => {
      if (icon) {
        button.classList.toggle("is-copied", copied);
        button.setAttribute("aria-label", copied ? "Copied" : label);
      } else button.textContent = copied ? "Copied" : label;
    };
    clearTimeout(timers.get(button));
    try {
      await navigator.clipboard.writeText(text);
      feedback(true);
      if (status) status.textContent = icon ? "Copied." : "Copied to clipboard.";
      scope.querySelector("[data-copy-fallback]")?.remove();
      timers.set(button, setTimeout(() => { feedback(false); if (status) status.textContent = ""; }, 2500));
    } catch {
      feedback(false);
      let fallback = scope.querySelector("[data-copy-fallback]");
      if (!fallback) {
        fallback = document.createElement("textarea");
        fallback.dataset.copyFallback = "";
        fallback.className = "copy-fallback";
        fallback.readOnly = true;
        fallback.setAttribute("aria-label", "Text to copy");
        scope.append(fallback);
      }
      fallback.value = text; fallback.focus(); fallback.select();
      if (status) status.textContent = "Press Ctrl+C or copy the selected text.";
    }
  });
})();
