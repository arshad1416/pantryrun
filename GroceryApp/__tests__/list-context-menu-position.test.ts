/**
 * The list actions menu must always land fully on screen, whether it opens
 * from a card's ⋯ button or a long-press near any edge.
 */

import { computeMenuPosition } from '../src/components/menuPosition';

const screen = { width: 400, height: 800 };
const menu = { width: 200, height: 230 };

describe('computeMenuPosition', () => {
  it('opens below the ⋯ button with right edges aligned', () => {
    const anchor = { x: 340, y: 200, width: 40, height: 40 };
    expect(computeMenuPosition(anchor, menu, screen)).toEqual({ left: 180, top: 244 });
  });

  it('never goes off the left edge for a long-press near x=0', () => {
    const pos = computeMenuPosition({ x: 0, y: 300, width: 0, height: 0 }, menu, screen);
    expect(pos.left).toBe(12);
  });

  it('stays inside the right edge', () => {
    const pos = computeMenuPosition({ x: 399, y: 300, width: 0, height: 0 }, menu, screen);
    expect(pos.left + menu.width).toBeLessThanOrEqual(screen.width - 12);
  });

  it('flips above the anchor near the bottom', () => {
    const anchor = { x: 340, y: 700, width: 40, height: 40 };
    const pos = computeMenuPosition(anchor, menu, screen);
    expect(pos.top).toBe(700 - 4 - menu.height);
  });

  it('clamps a menu that is taller or wider than the screen to the margin', () => {
    const pos = computeMenuPosition(
      { x: 10, y: 10, width: 0, height: 0 },
      { width: 500, height: 900 },
      screen,
    );
    expect(pos).toEqual({ left: 12, top: 12 });
  });
});
