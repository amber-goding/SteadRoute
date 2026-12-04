const workspace = document.querySelector("[data-participant-session]");
if (workspace) {
  const warning = workspace.querySelector("[data-session-warning]");
  const expiry = performance.now() + Number(workspace.dataset.expiresIn);
  const warnAfter = Number(workspace.dataset.warningMs);

  function checkSessionClock() {
    const remaining = expiry - performance.now();
    if (remaining <= 0) {
      workspace.hidden = true;
      window.location.reload();
    } else if (remaining <= warnAfter && !warning.textContent) {
      warning.textContent = warning.dataset.warningMessage;
    }
  }

  window.setTimeout(checkSessionClock, Math.max(0, Number(workspace.dataset.expiresIn) - warnAfter));
  window.setTimeout(checkSessionClock, Number(workspace.dataset.expiresIn));
  document.addEventListener("visibilitychange", checkSessionClock);
  window.addEventListener("pagehide", () => { workspace.hidden = true; });
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) window.location.reload();
  });
}
