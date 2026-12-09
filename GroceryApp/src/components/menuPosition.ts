/**
 * Placement for the list actions menu (ContextMenu), kept free of React
 * Native imports so it can be unit tested.
 */

/** Window-space rect the menu opens from. A touch point has width/height 0. */
export interface MenuAnchor {
  x: number;
  y: number;
  width: number;
  height: number;
}

export const SCREEN_MARGIN = 12;
const ANCHOR_GAP = 4;

/**
 * Place a menu of `menu` size next to `anchor` so it stays inside `screen`.
 * Prefers below the anchor with right edges aligned; flips above when it
 * doesn't fit below; then clamps to the screen margins on every side.
 */
export function computeMenuPosition(
  anchor: MenuAnchor,
  menu: { width: number; height: number },
  screen: { width: number; height: number },
  margin = SCREEN_MARGIN,
): { left: number; top: number } {
  const maxLeft = screen.width - margin - menu.width;
  const maxTop = screen.height - margin - menu.height;

  let left = anchor.x + anchor.width - menu.width;
  let top = anchor.y + anchor.height + ANCHOR_GAP;
  if (top > maxTop) {
    const above = anchor.y - ANCHOR_GAP - menu.height;
    top = above >= margin ? above : maxTop;
  }

  left = Math.max(margin, Math.min(left, maxLeft));
  top = Math.max(margin, Math.min(top, maxTop));
  return { left, top };
}
