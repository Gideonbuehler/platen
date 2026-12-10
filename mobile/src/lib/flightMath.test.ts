import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { coverScale, fitRect, frameOnto, layerScale, type Rect } from './flightMath';
import { draggedRect } from './zoomMath';

const W = 400;
const H = 800;

/**
 * Where a point of a layer ends up on screen: the layer (layerWidth ×
 * layerHeight, centred in the frame) is scaled about its centre, then the
 * frame (W × H at the origin) is translated and scaled about its own, as
 * React Native applies them.
 */
function onScreen(rect: Rect, scale: number, layerWidth: number, layerHeight: number, px: number, py: number) {
  const frame = frameOnto(rect, W, H);
  const layer = layerScale(rect, W, H, scale);
  const inFrameX = W / 2 + layer.scaleX * (px - layerWidth / 2);
  const inFrameY = H / 2 + layer.scaleY * (py - layerHeight / 2);
  return {
    x: W / 2 + frame.translateX + frame.scaleX * (inFrameX - W / 2),
    y: H / 2 + frame.translateY + frame.scaleY * (inFrameY - H / 2),
  };
}

function close(actual: number, expected: number, message?: string) {
  assert.ok(Math.abs(actual - expected) < 1e-6, `${message ?? ''} ${actual} ≠ ${expected}`);
}

describe('flying photo geometry', () => {
  it('fits a photo inside the screen, centred', () => {
    assert.deepEqual(fitRect(2, W, H), { x: 0, y: 300, width: 400, height: 200 });
    const tall = fitRect(0.25, W, H);
    close(tall.height, 800);
    close(tall.width, 200);
    close(tall.x, 100);
  });

  it('puts the frame exactly on the rectangle', () => {
    const rect = { x: 30, y: 500, width: 100, height: 100 };
    const frame = frameOnto(rect, W, H);
    // The frame's corners land on the rectangle's.
    const corner = (fx: number, fy: number) => ({
      x: W / 2 + frame.translateX + frame.scaleX * (fx - W / 2),
      y: H / 2 + frame.translateY + frame.scaleY * (fy - H / 2),
    });
    close(corner(0, 0).x, 30);
    close(corner(0, 0).y, 500);
    close(corner(W, H).x, 130);
    close(corner(W, H).y, 600);
  });

  it('starts a swipe close exactly where the dragged page has the photo', () => {
    // A 3:2 photo dragged down and to the side, shrunk to 70%.
    const photo = fitRect(1.5, W, H);
    const dx = 24;
    const dy = 180;
    const s = 0.7;
    const rect = draggedRect(photo, W, H, dx, dy, s);
    const scale = coverScale(rect, photo.width, photo.height);
    // The page moves every point p to centre + (dx, dy) + s·(p − centre); the
    // flying photo (the same image, drawn the same way) must match it.
    for (const [px, py] of [
      [0, 0],
      [W, H],
      [photo.x, photo.y],
      [photo.x + photo.width, photo.y + photo.height],
      [123, 456],
    ]) {
      const at = onScreen(rect, scale, W, H, px!, py!);
      close(at.x, W / 2 + dx + s * (px! - W / 2), 'x');
      close(at.y, H / 2 + dy + s * (py! - H / 2), 'y');
    }
  });

  it('lands a photo in its tile cropped the way the tile crops it', () => {
    const photo = fitRect(1.5, W, H); // 400 × 266.67, landscape
    const tile = { x: 200, y: 300, width: 100, height: 100 };
    const scale = coverScale(tile, photo.width, photo.height);
    // Covering a square, a landscape photo is as tall as the tile and centred on it.
    const top = onScreen(tile, scale, W, H, W / 2, photo.y);
    const bottom = onScreen(tile, scale, W, H, W / 2, photo.y + photo.height);
    close(top.y, 300);
    close(bottom.y, 400);
    const left = onScreen(tile, scale, W, H, photo.x, H / 2);
    const right = onScreen(tile, scale, W, H, photo.x + photo.width, H / 2);
    close((left.x + right.x) / 2, 250, 'centred');
    close(right.x - left.x, 150, 'wider than the tile, cropped by it');
  });

  it('opens onto exactly where the page then draws the photo', () => {
    const photo = fitRect(0.75, W, H);
    const scale = coverScale(photo, photo.width, photo.height);
    close(scale, 1);
    for (const [px, py] of [
      [0, 0],
      [W, H],
      [77, 640],
    ]) {
      const at = onScreen(photo, scale, W, H, px!, py!);
      close(at.x, px!);
      close(at.y, py!);
    }
  });

  it("draws the tile's thumbnail at the tile, as the tile does", () => {
    const tile = { x: 12, y: 40, width: 96, height: 96 };
    const scale = coverScale(tile, tile.width, tile.height);
    close(scale, 1);
    const topLeft = onScreen(tile, scale, tile.width, tile.height, 0, 0);
    const bottomRight = onScreen(tile, scale, tile.width, tile.height, 96, 96);
    close(topLeft.x, 12);
    close(topLeft.y, 40);
    close(bottomRight.x, 108);
    close(bottomRight.y, 136);
  });

  it('never divides by zero', () => {
    const frame = frameOnto({ x: 0, y: 0, width: 0, height: 0 }, W, H);
    assert.ok(Number.isFinite(frame.scaleX) && Number.isFinite(frame.scaleY));
    const layer = layerScale({ x: 0, y: 0, width: 0, height: 0 }, W, H, 1);
    assert.ok(Number.isFinite(layer.scaleX) && Number.isFinite(layer.scaleY));
    assert.ok(Number.isFinite(coverScale({ x: 0, y: 0, width: 10, height: 10 }, 0, 0)));
  });
});
