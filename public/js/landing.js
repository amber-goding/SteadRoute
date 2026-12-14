// Landing page enhancements. Everything works without this file: the example
// comparison shows three programs, every section is visible, and the map keeps
// its still light. Nothing here reads or stores anything about the visitor.
(() => {
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");

  // Sections settle into place as they arrive. Only things still below the
  // fold are touched, so nothing is ever left hidden, and people who ask for
  // less motion see everything at once.
  if (!reduce.matches) {
    let waiting = [];
    for (const el of document.querySelectorAll("[data-reveal]")) {
      if (el.getBoundingClientRect().top < window.innerHeight) continue;
      el.style.setProperty("--i", el.dataset.i || "0");
      el.classList.add("reveal");
      waiting.push(el);
    }
    // Anything the visitor has reached or scrolled past arrives, even when a jump skipped it.
    let queued = 0;
    const arrive = () => {
      queued = 0;
      const line = window.innerHeight * 0.92;
      waiting = waiting.filter((el) => {
        if (el.getBoundingClientRect().top >= line) return true;
        el.classList.add("is-in");
        return false;
      });
      if (!waiting.length) {
        window.removeEventListener("scroll", ask);
        window.removeEventListener("resize", ask);
      }
    };
    function ask() {
      if (!queued) queued = requestAnimationFrame(arrive);
    }
    window.addEventListener("scroll", ask, { passive: true });
    window.addEventListener("resize", ask);
  }

  // The example comparison: choose up to three programs, and hide the facts
  // they share. The table is plain markup, so this only shows and hides cells.
  const compare = document.querySelector("[data-compare]");
  if (compare) {
    const controls = compare.querySelector("[data-controls]");
    const picks = [...compare.querySelectorAll("[data-pick]")];
    const only = compare.querySelector("[data-differences]");
    const status = compare.querySelector("[data-status]");
    const facts = [...compare.querySelectorAll("tr[data-fact]")];
    const limit = 3;

    const update = (announce) => {
      const chosen = new Set(picks.filter((box) => box.checked).map((box) => box.value));
      for (const box of picks) box.disabled = !box.checked && chosen.size >= limit;
      for (const cell of compare.querySelectorAll("[data-program]")) cell.hidden = !chosen.has(cell.dataset.program);

      let shownFacts = 0;
      for (const row of facts) {
        const values = [...row.querySelectorAll("td[data-program]")].filter((cell) => !cell.hidden)
          .map((cell) => cell.textContent.replace(/\s+/g, " ").replace(/Lowest known/, "").trim());
        const same = values.length > 1 && values.every((value) => value === values[0]);
        row.hidden = only.checked && same;
        if (!row.hidden) shownFacts += 1;
      }

      // The lowest weekly cost among the programs on show, once there are two to compare.
      const costs = [...compare.querySelectorAll("td[data-cost]")].filter((cell) => !cell.hidden);
      const low = costs.length > 1 ? Math.min(...costs.map((cell) => Number(cell.dataset.cost))) : null;
      for (const cell of costs) cell.querySelector("[data-lowest]").hidden = Number(cell.dataset.cost) !== low;
      for (const cell of compare.querySelectorAll("td[data-cost]")) if (cell.hidden) cell.querySelector("[data-lowest]").hidden = true;

      if (announce) {
        status.textContent = chosen.size === 0
          ? "Choose at least one program to compare."
          : `Comparing ${chosen.size} ${chosen.size === 1 ? "program" : "programs"}. Showing ${shownFacts} of ${facts.length} facts.`;
      }
    };

    for (const box of picks) box.addEventListener("change", () => update(true));
    only.addEventListener("change", () => update(true));
    controls.hidden = false;
    update(false);
  }

  // The map: a soft light follows a mouse pointer. Touch and keyboard users
  // see the map as drawn, and people who ask for reduced motion get no light.
  const hero = document.querySelector(".hero");
  const art = hero && hero.querySelector(".hero-art");
  const spot = art && art.querySelector(".art-spot");
  if (hero && art && spot && !reduce.matches) {
    const home = { x: 1330, y: 318 };
    let target = { ...home };
    let now = { ...home };
    let frame = 0;

    const glide = () => {
      now = { x: now.x + (target.x - now.x) * 0.16, y: now.y + (target.y - now.y) * 0.16 };
      spot.setAttribute("cx", now.x.toFixed(1));
      spot.setAttribute("cy", now.y.toFixed(1));
      frame = Math.abs(target.x - now.x) + Math.abs(target.y - now.y) > 0.5 ? requestAnimationFrame(glide) : 0;
    };
    const aim = (point) => {
      target = point;
      if (!frame) frame = requestAnimationFrame(glide);
    };

    hero.addEventListener("pointermove", (event) => {
      if (event.pointerType !== "mouse") return;
      const matrix = art.getScreenCTM();
      if (!matrix) return;
      const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
      aim({ x: point.x, y: point.y });
    });
    hero.addEventListener("pointerleave", () => aim({ ...home }));
  }
})();
