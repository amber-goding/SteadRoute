// Progressive enhancement for the search filters. Everything works without
// it: filters apply only when the form is submitted, and "Cancel changes" is
// a submit button that returns to the applied search (both POST, so criteria
// never appear in a URL).
//
// - Marks unapplied changes, so pending choices are distinguished from the
//   applied search shown above the results.
// - Moves focus to the error summary after a failed submission, and from an
//   error summary link to its field.
// - Returns focus to the program's card after Back to results.
// - Relabels the automatic sort option as a destination is typed or cleared.
(() => {
  const summary = document.querySelector(".error-summary");
  if (summary) {
    if (document.activeElement === document.body || document.activeElement === null) summary.focus();
    summary.addEventListener("click", (event) => {
      const link = event.target.closest("a[href^='#']");
      const field = link && document.getElementById(link.getAttribute("href").slice(1));
      if (!field) return;
      event.preventDefault();
      const label = document.querySelector(`label[for="${field.id}"]`);
      (label || field).scrollIntoView({ block: "start" });
      field.focus({ preventScroll: true });
    });
  }

  // Back to results ends the address with #result-<id>. Move focus to that
  // program's card heading, so keyboard and screen reader users continue
  // from the card they opened. Without JavaScript the browser scrolls there
  // and continues keyboard navigation from that heading.
  if (!summary && location.hash.startsWith("#result-")) {
    const heading = document.getElementById(location.hash.slice(1));
    if (heading && heading.classList.contains("result-card__title")) heading.focus();
  }

  const form = document.querySelector("[data-search-form]");
  const status = form && form.querySelector("[data-pending-status]");
  if (!form || !status) return;

  const fields = [...form.elements].filter((el) => el.name && el.type !== "hidden" && el.type !== "submit");
  const initialValue = (el) => {
    if (el.type === "checkbox") return String(el.defaultChecked);
    if (el.tagName === "SELECT") return ([...el.options].find((option) => option.defaultSelected) || el.options[0]).value;
    return el.defaultValue;
  };
  const currentValue = (el) => (el.type === "checkbox" ? String(el.checked) : el.value);
  const initialText = status.textContent;

  const update = () => {
    const dirty = fields.some((el) => currentValue(el) !== initialValue(el));
    form.classList.toggle("is-dirty", dirty);
    status.textContent = dirty ? "Changes waiting to be applied. Select Apply filters to update the results, or Cancel changes." : initialText;
  };
  form.addEventListener("input", update);
  form.addEventListener("change", update);

  // The automatic sort option says what it will do for the destination being
  // typed: nearest first with a city or ZIP, program name without one. Its
  // value stays empty, so relabeling is not a change by itself. Without
  // JavaScript the label follows the destination after Apply.
  const place = form.querySelector("#place");
  const automatic = form.querySelector("#sort option[value='']");
  if (place && automatic && automatic.dataset.automaticWithDestination) {
    const relabel = () => {
      automatic.textContent = place.value.trim() === "" ? automatic.dataset.automaticWithoutDestination : automatic.dataset.automaticWithDestination;
    };
    place.addEventListener("input", relabel);
    relabel();
  }
})();


// Keep the applied search, unsent filter edits and focus in place. The server
// still checks availability, ordering and the three-program limit on every POST.
(() => {
  let panel = document.querySelector(".results .comparison-panel");
  if (!panel || document.querySelector("#comparison-replace") || !window.HTMLDialogElement || !window.fetch) return;
  const dialog = document.createElement("dialog");
  dialog.className = "comparison-dialog";
  dialog.setAttribute("aria-labelledby", "comparison-replace");
  const dock = document.createElement("div");
  dock.className = "compare-dock";
  const status = document.createElement("span");
  status.setAttribute("role", "status");
  const shortcut = document.createElement("button");
  shortcut.className = "button";
  dock.append(status, shortcut);
  document.body.append(dialog, dock);

  function refresh() {
    const ids = Array.from(panel.querySelectorAll("[name=remove]"), button => button.value);
    for (const input of document.querySelectorAll("input[name=comparison]")) {
      input.disabled = !ids.length;
      input.value = ids.join(",");
    }
    for (const button of document.querySelectorAll(".result-card .comparison-toggle")) {
      button.setAttribute("aria-pressed", String(ids.includes(button.value)));
      const replace = ids.length === Number(panel.dataset.limit) && !ids.includes(button.value);
      button.form.action = "/search#" + (replace ? "comparison-replace" : button.id);
    }
    status.textContent = ids.length + " of " + panel.dataset.limit + " selected";
    shortcut.textContent = ids.length > 1 ? "Compare now" : "View selection";
    dock.hidden = !ids.length;
  }
  refresh();
  shortcut.onclick = () => {
    const form = panel.querySelector("form[action='/compare']");
    if (form) form.requestSubmit();
    else panel.querySelector("h2").focus();
  };

  let opener;
  let busy = false;
  dialog.oncancel = event => { if (busy) event.preventDefault(); };
  dialog.onclose = () => { if (!dialog.open) dialog.replaceChildren(); };
  // Keep the focused action clear of the floating shortcut on small screens.
  function clearShortcut(control) {
    if (dock.hidden || !control.closest(".result-card")) return;
    const overlap = control.getBoundingClientRect().bottom + 8 - dock.getBoundingClientRect().top;
    if (overlap > 0 && overlap < 110) window.scrollBy({ top: overlap, behavior: "instant" });
  }
  document.addEventListener("focusin", event => {
    if (event.target.matches(":focus-visible")) clearShortcut(event.target);
  });
  document.addEventListener("submit", async event => {
    const button = event.submitter;
    if (!button) return;
    if (button.closest(".comparison-cancel")) {
      event.preventDefault();
      if (!busy) dialog.close();
      return;
    }
    if (!button.matches(".result-card .comparison-toggle, .comparison-selected [name=remove], dialog [name=replacement]")) return;
    event.preventDefault();
    if (busy) return;
    busy = true;
    shortcut.disabled = true;
    const form = event.target;
    const body = new URLSearchParams(new FormData(form));
    body.set(button.name, button.value);
    button.setAttribute("aria-busy", "true");
    try {
      const response = await fetch("/search", {
        method: "POST", body, headers: { "X-SteadRoute": "comparison" }, redirect: "error",
      });
      if (!response.ok) throw new Error();
      const fragment = new DOMParser().parseFromString(await response.text(), "text/html");
      const next = fragment.querySelector("[aria-labelledby=comparison-selection]");
      if (!next) throw new Error();
      const picker = fragment.querySelector(".comparison-panel--replace");
      if (picker) {
        opener = button;
        dialog.replaceChildren(picker);
        dialog.showModal();
        picker.querySelector("h2").focus();
        return;
      }
      const anchor = dialog.open ? opener : button;
      if (dialog.open) dialog.close();
      const top = anchor.getBoundingClientRect().top;
      const removing = panel.contains(anchor);
      panel.replaceWith(next);
      panel = next;
      refresh();
      if (removing || panel.querySelector("[role=alert]")) {
        panel.querySelector("h2").focus();
      } else {
        window.scrollBy({ top: anchor.getBoundingClientRect().top - top, behavior: "instant" });
        if (document.activeElement === anchor) clearShortcut(anchor);
      }
    } catch {
      // Fall back to the original form, including the clicked button's value.
      const field = document.createElement("input");
      field.type = "hidden";
      field.name = button.name;
      field.value = button.value;
      form.append(field);
      form.submit();
    } finally {
      busy = false;
      shortcut.disabled = false;
      button.removeAttribute("aria-busy");
    }
  });
})();
