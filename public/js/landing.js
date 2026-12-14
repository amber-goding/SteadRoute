// Landing page enhancements. Everything works without this file: the example
// profile is then shown assembled, and the map keeps its still light. Nothing
// here reads or stores anything about the visitor.
(() => {
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
  const clamp = (value) => Math.max(0, Math.min(1, value));

  // The example profile: six loose questions drift together into one card.
  // While it plays, the card stays in view and the scroll position drives the
  // motion, so the visitor sets the pace. If the screen is too short to hold
  // the card and its loose pieces, the motion simply follows the section up
  // the page instead.
  const gather = document.querySelector("[data-gather]");
  if (gather) {
    const stage = gather.querySelector(".gather__stage");
    const card = gather.querySelector(".gather__card");
    const list = gather.querySelector(".gather__rows");
    const rows = [...list.children];
    // Where each question starts across the section, and how it leans.
    const across = [0.03, 0.97, 0.34, 0.74, 0.12, 0.58];
    const tilt = [-4, 3.5, -2.5, 4, -3.5, 2.5];
    let pinned = false;
    let stick = 0;
    let travel = 0;

    const layout = () => {
      const width = gather.clientWidth;
      const narrow = width < 620;
      const viewport = window.innerHeight;

      if (reduce.matches) {
        pinned = false;
        gather.classList.remove("gather--pinned");
        gather.style.removeProperty("height");
        gather.style.setProperty("--pad", "0px");
        return;
      }

      // Each row starts a little further from its neighbours than it ends, so
      // the gaps between rows only widen while they are apart and none touch.
      const oldPad = parseFloat(gather.style.getPropertyValue("--pad")) || 0;
      const base = stage.offsetHeight - 2 * oldPad;
      const spread = Math.min(44, (viewport - base - 64) / 5);
      pinned = spread >= 14;
      const room = Math.max(spread, 14);
      const pad = 2.5 * room + 14;
      gather.style.setProperty("--pad", `${pad.toFixed(0)}px`);

      rows.forEach((row, i) => {
        const start = parseFloat(getComputedStyle(row).getPropertyValue("--w0")) || 260;
        const home = row.offsetLeft + list.offsetLeft + card.offsetLeft;
        const left = across[i % across.length] * Math.max(0, width - start);
        row.style.setProperty("--sx", `${(left - home).toFixed(1)}px`);
        row.style.setProperty("--sy", `${((i - 2.5) * room).toFixed(1)}px`);
        row.style.setProperty("--sr", String(tilt[i % tilt.length] * (narrow ? 0.7 : 1)));
      });

      if (pinned) {
        const height = base + 2 * pad;
        stick = Math.max(8, (viewport - height) / 2);
        travel = viewport * 0.9;
        gather.classList.add("gather--pinned");
        gather.style.setProperty("--stick", `${stick.toFixed(0)}px`);
        gather.style.height = `${(height + travel).toFixed(0)}px`;
      } else {
        gather.classList.remove("gather--pinned");
        gather.style.removeProperty("height");
      }
    };

    const progress = () => {
      let p = 1;
      if (!reduce.matches) {
        const { top } = gather.getBoundingClientRect();
        p = pinned
          ? clamp((stick - top) / (travel * 0.85))
          : clamp((window.innerHeight * 0.88 - top) / (window.innerHeight * 0.55));
      }
      gather.style.setProperty("--p", p.toFixed(3));
    };

    const refresh = () => { layout(); progress(); };
    let queued = 0;
    window.addEventListener("scroll", () => {
      if (!queued) queued = requestAnimationFrame(() => { queued = 0; progress(); });
    }, { passive: true });
    window.addEventListener("resize", refresh);
    new ResizeObserver(refresh).observe(stage);
    if (reduce.addEventListener) reduce.addEventListener("change", refresh);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(refresh);
    refresh();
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
