// Vertical timeline rail shared by the catalog list and actor pages. Entries
// rise in the first time they scroll into view, the rail fills down to the
// reading line, and the entry on that line gets a live dot.
export function mountRail(list: HTMLElement, rowSelector = ":scope > li") {
  const rows = () => list.querySelectorAll<HTMLElement>(rowSelector);
  if ("IntersectionObserver" in window) {
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches)
      list.dataset.animate = "";
    const reveal = new IntersectionObserver(
      (seen) => {
        for (const entry of seen) {
          if (!entry.isIntersecting) continue;
          (entry.target as HTMLElement).dataset.revealed = "";
          reveal.unobserve(entry.target);
        }
      },
      { rootMargin: "0px 0px -6% 0px" },
    );
    rows().forEach((row) => reveal.observe(row));
  }
  let frame = 0;
  function track() {
    frame = 0;
    const box = list.getBoundingClientRect();
    const line = innerHeight * 0.45;
    // Wide screens zoom the body, so measured boxes are larger than CSS
    // pixels. Convert back before writing a length.
    const height = list.offsetHeight;
    const scale = box.height / height || 1;
    list.style.setProperty(
      "--rail-progress",
      `${Math.max(0, Math.min(height, (line - box.top) / scale))}px`,
    );
    // Rows are read in DOM order because the catalog re-sorts them in place.
    let current: HTMLElement | undefined;
    for (const row of rows()) {
      if (row.hidden) continue;
      if (row.getBoundingClientRect().top > line) break;
      current = row;
    }
    rows().forEach((row) =>
      row.toggleAttribute("data-current", row === current),
    );
  }
  const request = () => {
    if (!frame) frame = requestAnimationFrame(track);
  };
  addEventListener("scroll", request, { passive: true });
  addEventListener("resize", request);
  request();
  return request;
}
