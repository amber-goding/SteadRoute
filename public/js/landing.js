// Landing page enhancements. Everything works without this file: the example
// profile is then shown assembled, and the map keeps its still light. Nothing
// here reads or stores anything about the visitor.
(() => {
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
  const clamp = (value) => Math.max(0, Math.min(1, value));

  // The example profile: six questions start in two tidy columns beside the
  // card and settle into its rows as the section scrolls into view.
  const gather = document.querySelector("[data-gather]");
  if (gather) {
    const card = gather.querySelector(".gather__card");
    const list = gather.querySelector(".gather__rows");
    const rows = [...list.children];
    const tilt = [-2.5, 2, -1.5, 2.5, -2, 1.5];
    // Each row starts a little lower than the one above, so the gaps between
    // rows only widen while they are apart and no two ever touch.
    const lift = [-16, -9, -2, 5, 12, 19];

    // Even rows start at the left edge, odd rows at the right, near their place
    // in the card. Measured from the page, so it holds at any width.
    const place = () => {
      const width = gather.clientWidth;
      const narrow = width < 620;
      const edge = Math.min(24, width * 0.02);
      rows.forEach((row, i) => {
        const start = parseFloat(getComputedStyle(row).getPropertyValue("--w0")) || 260;
        const home = row.offsetLeft + list.offsetLeft + card.offsetLeft;
        const left = i % 2 === 0 ? edge : width - edge - start;
        row.style.setProperty("--sx", `${(left - home).toFixed(1)}px`);
        row.style.setProperty("--sy", `${(lift[i % lift.length] * (narrow ? 0.4 : 1)).toFixed(1)}px`);
        row.style.setProperty("--sr", String(tilt[i % tilt.length] * (narrow ? 0.7 : 1)));
      });
    };

    const progress = () => {
      if (reduce.matches) {
        gather.style.setProperty("--p", "1");
        return;
      }
      const viewport = window.innerHeight;
      const { top } = gather.getBoundingClientRect();
      gather.style.setProperty("--p", clamp((viewport * 0.88 - top) / (viewport * 0.55)).toFixed(3));
    };

    let queued = 0;
    window.addEventListener("scroll", () => {
      if (!queued) queued = requestAnimationFrame(() => { queued = 0; progress(); });
    }, { passive: true });
    new ResizeObserver(() => { place(); progress(); }).observe(gather);
    if (reduce.addEventListener) reduce.addEventListener("change", progress);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { place(); progress(); });
    place();
    progress();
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
