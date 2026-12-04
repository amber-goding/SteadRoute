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
