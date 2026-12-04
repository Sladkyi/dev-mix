import { useLayoutEffect } from 'react';
import useApp from './node_modules/@deepseek-harness-tui/dsh-tui/lib/types/ink/hooks/use-app.js';
import instances from './node_modules/@deepseek-harness-tui/dsh-tui/lib/types/ink/instances.js';
import { createScreen, setCellAt } from './node_modules/@deepseek-harness-tui/dsh-tui/lib/types/ink/screen.js';
import { PTY_BACKLOG_BYTES } from './node_modules/@deepseek-harness-tui/dsh-tui/lib/types/ink/constants.js';
import { isMinimalUiMode } from './node_modules/@deepseek-harness-tui/dsh-tui/lib/types/minimalUiMode.js';
import { isEnvTruthy } from './node_modules/@deepseek-harness-tui/dsh-tui/lib/types/utils/envUtils.js';

const CLOSE_MS = 210;
const OPEN_MS = 290;
const PERIOD = 1000 / 90;

// Layout effects run after a navigation commit and before Ink paints it.
// Each renderer owns its route and clock, including when rendering to a custom TTY.
export function useWindowLayer(layer, ...route) {
  const { stdout } = useApp();
  const id = JSON.stringify(route);
  useLayoutEffect(() => {
    const motion = instances.get(stdout)?.windowMotion;
    if (!motion) return;
    motion.layers[layer] = id;
    return () => { delete motion.layers[layer]; };
  }, [stdout, layer, id]);
}

function blankLike(source, styles) {
  return createScreen(source.width, source.height, styles, source.charPool, source.hyperlinkPool);
}

// Resample complete terminal cells, keeping the original style, combining marks
// and grapheme. Chimney stores the width tag in the low two bits of word 1.
function fold(target, source, extent, styles) {
  const { width, height } = source;
  const w = Math.min(width, 3 + Math.round((width - 3) * extent));
  const h = Math.min(height, 1 + Math.round((height - 1) * extent ** 1.55));
  const left = Math.floor((width - w) / 2);
  const top = Math.floor((height - h) / 2);
  target.cells64.fill(0n);
  target.damage = { x: 0, y: 0, width, height };
  for (let y = 0; y < h; y++) {
    const row = Math.floor((y + 0.5) * height / h) * width;
    const dest = (top + y) * width + left;
    for (let x = 0; x < w; x++) {
      const sourceX = Math.floor((x + 0.5) * width / w);
      const i = (row + sourceX) * 2;
      const j = (dest + x) * 2;
      const tag = source.cells[i + 1] & 3;
      if (tag > 1) continue;
      if (tag === 1) {
        if (x + 1 === w || sourceX + 1 === width || (source.cells[i + 3] & 3) !== 2) continue;
        target.cells[j + 2] = source.cells[i + 2];
        target.cells[j + 3] = source.cells[i + 3];
        x++;
      }
      target.cells[j] = source.cells[i];
      target.cells[j + 1] = source.cells[i + 1];
    }
  }
  // The folding glass has a fine rim. Its two sides meet in one short dash.
  const pen = { char: '-', width: 0, styleId: styles.withDim(styles.none) };
  for (const y of h === 1 ? [top] : [top, top + h - 1]) {
    for (let x = left; x < left + w; x++) {
      pen.char = x === left || x === left + w - 1 ? '+' : '-';
      setCellAt(target, x, y, pen);
    }
  }
  for (let y = top + 1; y < top + h - 1; y++) {
    pen.char = '|';
    setCellAt(target, left, y, pen);
    setCellAt(target, left + w - 1, y, pen);
  }
}

export class WindowTransition {
  layers = {};
  lastView;
  animation;
  timer;

  reset() {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.animation = undefined;
    this.lastView = undefined;
  }

  finish(ink) {
    if (!this.animation) return false;
    this.animation.finish = true;
    ink.renderNow();
    return true;
  }

  schedule(ink, start) {
    if (this.timer !== undefined) return;
    const now = performance.now();
    const tick = Math.floor((now - start) / PERIOD) + 1;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      if (ink.isPaused || ink.isUnmounted) return;
      // Drop obsolete frames on a slow PTY. Wall time determines the extent.
      if (ink.options.stdout.writableLength > PTY_BACKLOG_BYTES) this.schedule(ink, start);
      else ink.onRender();
    }, Math.max(1, Math.ceil(start + tick * PERIOD - now)));
    this.timer.unref?.();
  }

  present(ink, next, now = performance.now()) {
    const { screen } = next;
    const logical = ink.frontFrame;
    const previous = this.animation?.display ?? logical;
    const enabled = ink.altScreenActive && ink.options.stdout.isTTY && !ink.needsEraseBeforePaint
      && this.layers.page != null && !isMinimalUiMode()
      && process.env.DEVNEYA_REDUCED_MOTION !== '1' && process.env.TERM !== 'dumb' && !isEnvTruthy(process.env.DSH_TUI_ACCESSIBILITY)
      && !logical.images?.length && !next.images?.length && screen.width >= 4 && screen.height >= 3
      && previous.screen.width === screen.width && previous.screen.height === screen.height;
    const view = enabled ? JSON.stringify([this.layers.page, this.layers.detail]) : undefined;
    if (enabled && this.lastView !== undefined && view !== this.lastView) {
      const source = blankLike(previous.screen, ink.stylePool);
      source.cells64.set(previous.screen.cells64.subarray(0, screen.width * screen.height));
      clearTimeout(this.timer);
      this.timer = undefined;
      this.animation = { start: now, source, buffers: [blankLike(screen, ink.stylePool), blankLike(screen, ink.stylePool)], index: 0 };
    }
    this.lastView = view;
    const a = this.animation;
    if (!a) return;
    const elapsed = now - a.start;
    if (!enabled || a.finish || elapsed >= CLOSE_MS + OPEN_MS) {
      this.reset();
      this.lastView = view;
      // The final diff must compare the last folded raster to the live UI.
      return { previous, next: { ...next, scrollHint: null } };
    }
    // Typing indicators or other React commits can arrive between clock ticks.
    // Keep their live frame for the next sample without generating extra poses.
    const slot = Math.floor(elapsed / PERIOD);
    this.schedule(ink, a.start);
    if (a.display && slot === a.slot) return { previous, next: a.display };
    a.slot = slot;
    const closing = elapsed < CLOSE_MS;
    const t = closing ? 1 - elapsed / CLOSE_MS : (elapsed - CLOSE_MS) / OPEN_MS;
    const extent = t * (0.25 + 0.75 * t * (3 - 2 * t));
    const buffer = a.buffers[a.index];
    a.index = 1 - a.index;
    fold(buffer, closing ? a.source : screen, extent, ink.stylePool);
    a.display = { ...next, screen: buffer, scrollHint: null };
    return { previous, next: a.display };
  }
}
