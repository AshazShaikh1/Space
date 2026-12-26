export type NavDirection = "up" | "down" | "left" | "right";

export interface SpatialCandidate<T> {
  key: T;
  el: HTMLElement | null | undefined;
}

/**
 * Pick the visually closest element in the requested cardinal direction
 * using rendered DOM bounding rects. Returns null if nothing exists in that direction.
 */
export function findSpatialTarget<T>(
  currentEl: HTMLElement | null | undefined,
  candidates: Array<SpatialCandidate<T>>,
  direction: NavDirection
): T | null {
  if (!currentEl) return null;
  const curRect = currentEl.getBoundingClientRect();
  if (curRect.width === 0 && curRect.height === 0) return null;

  const curCx = curRect.left + curRect.width / 2;
  const curCy = curRect.top + curRect.height / 2;
  const threshold = 14;
  const rowTolerance = 42;

  const measured = candidates
    .filter((c): c is { key: T; el: HTMLElement } => Boolean(c.el && c.el !== currentEl))
    .map((c) => {
      const r = c.el.getBoundingClientRect();
      return {
        key: c.key,
        cx: r.left + r.width / 2,
        cy: r.top + r.height / 2,
        w: r.width,
        h: r.height,
      };
    })
    .filter((m) => m.w > 0 && m.h > 0);

  if (direction === "down" || direction === "up") {
    const verticalHits = measured.filter((m) =>
      direction === "down" ? m.cy > curCy + threshold : m.cy < curCy - threshold
    );
    if (verticalHits.length === 0) return null;

    let minDy = Infinity;
    for (const m of verticalHits) {
      const dy = Math.abs(m.cy - curCy);
      if (dy < minDy) minDy = dy;
    }

    const nearestRow = verticalHits.filter((m) => Math.abs(m.cy - curCy) <= minDy + rowTolerance);
    nearestRow.sort((a, b) => {
      const dxDiff = Math.abs(a.cx - curCx) - Math.abs(b.cx - curCx);
      if (Math.abs(dxDiff) > 2) return dxDiff;
      return Math.abs(a.cy - curCy) - Math.abs(b.cy - curCy);
    });
    return nearestRow[0]?.key ?? null;
  }

  // Horizontal: prefer candidates on the same visual row first, then nearest in direction
  const horizontalHits = measured.filter((m) =>
    direction === "right" ? m.cx > curCx + threshold : m.cx < curCx - threshold
  );
  if (horizontalHits.length === 0) return null;

  const sameRow = horizontalHits.filter((m) => Math.abs(m.cy - curCy) <= rowTolerance);
  const pool = sameRow.length > 0 ? sameRow : horizontalHits;
  pool.sort((a, b) => {
    const scoreA = Math.abs(a.cx - curCx) + Math.abs(a.cy - curCy) * 1.5;
    const scoreB = Math.abs(b.cx - curCx) + Math.abs(b.cy - curCy) * 1.5;
    return scoreA - scoreB;
  });
  return pool[0]?.key ?? null;
}
