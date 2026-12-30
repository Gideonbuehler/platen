import type { computeLayout } from './justified';

type Layout = ReturnType<typeof computeLayout>;

export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** The photos a box touches, in the grid's own coordinates. */
export function photosInBox(layout: Pick<Layout, 'sections'>, box: Box): string[] {
  const ids: string[] = [];
  for (const { headerTop, tiles } of layout.sections) {
    if (headerTop > box.bottom) break;
    for (const tile of tiles) {
      if (
        tile.top <= box.bottom &&
        tile.top + tile.height >= box.top &&
        tile.left <= box.right &&
        tile.left + tile.width >= box.left
      ) {
        ids.push(tile.asset.id);
      }
    }
  }
  return ids;
}

/** A press that moves less than this is a click. */
const START_PX = 6;
/** This close to the top or bottom of the window, the page scrolls along. */
const EDGE_PX = 70;
const MAX_SCROLL_PX = 22;

/**
 * Selecting photos by dragging a box over them with the mouse. A finger does
 * not: it scrolls the page, and holds to select.
 */
export class DragSelection {
  /** Where it began in the grid, so scrolling takes the box along. */
  private from: { x: number; y: number } | null = null;
  private pointer = { x: 0, y: 0 };
  private before: Set<string> | null = null;
  private hits = '';
  private frame = 0;

  constructor(
    private readonly grid: HTMLElement,
    private readonly box: () => HTMLElement | null,
    private readonly now: () => {
      layout: Layout;
      selection: Set<string>;
      onSelectionChange: (next: Set<string>) => void;
    },
  ) {
    grid.addEventListener('pointerdown', this.onDown);
  }

  stop(): void {
    this.end();
    this.grid.removeEventListener('pointerdown', this.onDown);
  }

  private at(): { x: number; y: number } {
    const { left, top } = this.grid.getBoundingClientRect();
    return { x: this.pointer.x - left, y: this.pointer.y - top };
  }

  private readonly onDown = (event: PointerEvent) => {
    if (event.pointerType === 'touch' || event.button !== 0 || event.shiftKey) return;
    this.end();
    this.pointer = { x: event.clientX, y: event.clientY };
    this.from = this.at();
    window.addEventListener('pointermove', this.onMove);
    window.addEventListener('pointerup', this.onUp);
    window.addEventListener('pointercancel', this.onUp);
    window.addEventListener('blur', this.onUp);
    window.addEventListener('keydown', this.onKey, true);
    document.addEventListener('selectstart', this.cancel);
  };

  private readonly cancel = (event: Event) => event.preventDefault();

  private readonly onMove = (event: PointerEvent) => {
    if (!this.from) return;
    // Let go of outside the window, where nobody said so.
    if (event.buttons === 0) return this.onUp();
    this.pointer = { x: event.clientX, y: event.clientY };
    if (!this.before) {
      const at = this.at();
      if (Math.hypot(at.x - this.from.x, at.y - this.from.y) < START_PX) return;
      this.before = new Set(this.now().selection);
      this.grid.classList.add('is-dragging');
    }
    if (!this.frame) this.frame = requestAnimationFrame(this.step);
  };

  /** Draws the box and selects; again on the next frame while the page scrolls along. */
  private readonly step = () => {
    this.frame = 0;
    if (!this.from || !this.before) return;

    const { y } = this.pointer;
    const over = y < EDGE_PX ? y - EDGE_PX : Math.max(0, y - (window.innerHeight - EDGE_PX));
    if (over !== 0) {
      const was = window.scrollY;
      window.scrollBy(0, Math.max(-1, Math.min(1, over / EDGE_PX)) * MAX_SCROLL_PX);
      if (window.scrollY !== was) this.frame = requestAnimationFrame(this.step);
    }

    const at = this.at();
    const area = {
      left: Math.max(0, Math.min(at.x, this.from.x)),
      top: Math.max(0, Math.min(at.y, this.from.y)),
      right: Math.min(this.grid.clientWidth, Math.max(at.x, this.from.x)),
      bottom: Math.min(this.grid.clientHeight, Math.max(at.y, this.from.y)),
    };
    const box = this.box();
    if (box) {
      box.hidden = false;
      box.style.left = `${area.left}px`;
      box.style.top = `${area.top}px`;
      box.style.width = `${area.right - area.left}px`;
      box.style.height = `${area.bottom - area.top}px`;
    }

    const { layout, onSelectionChange } = this.now();
    const ids = photosInBox(layout, area);
    const hits = ids.join();
    if (hits === this.hits) return;
    this.hits = hits;
    onSelectionChange(new Set([...this.before, ...ids]));
  };

  private readonly onUp = () => {
    if (this.before) {
      // The click that follows would open the photo it ended on.
      const swallow = (event: MouseEvent) => {
        event.stopPropagation();
        event.preventDefault();
      };
      window.addEventListener('click', swallow, { capture: true, once: true });
      window.setTimeout(() => window.removeEventListener('click', swallow, true), 0);
    }
    this.end();
  };

  private readonly onKey = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || !this.before) return;
    event.stopPropagation();
    this.now().onSelectionChange(this.before);
    this.onUp();
  };

  private end(): void {
    this.from = null;
    this.before = null;
    this.hits = '';
    if (this.frame) cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.grid.classList.remove('is-dragging');
    const box = this.box();
    if (box) box.hidden = true;
    window.removeEventListener('pointermove', this.onMove);
    window.removeEventListener('pointerup', this.onUp);
    window.removeEventListener('pointercancel', this.onUp);
    window.removeEventListener('blur', this.onUp);
    window.removeEventListener('keydown', this.onKey, true);
    document.removeEventListener('selectstart', this.cancel);
  }
}
