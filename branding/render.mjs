// Generates every Platen icon asset, and the Android widget-picker previews,
// from one set of coordinates.
//
//   npm run brand
//
// The mark is a small illustration rather than a glyph: three instant-film
// prints fanned on a violet ground, the front one holding a landscape — a
// warm sun over two ranges of hills in the app's violets. Soft shadows give
// the stack depth, and the two prints behind are tinted down so the front one
// reads first. It is meant to look like your photos, kept, not like a camera.
//
// Everything is drawn on a 1024 grid. Change the geometry here and re-run; do
// not hand-edit the PNGs, which are outputs.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

// --- palette -------------------------------------------------------------------
const VIOLET = '#8b7cf6';
const VIOLET_LIGHT = '#a99dff';
const VIOLET_DEEP = '#6a57e8';
const SHADOW = '#1b0f5c';
const SURFACE = '#141418';

/** Rounded rectangle as a path. */
const rr = (x, y, w, h, r) =>
  `M${x + r} ${y} H${x + w - r} A${r} ${r} 0 0 1 ${x + w} ${y + r} ` +
  `V${y + h - r} A${r} ${r} 0 0 1 ${x + w - r} ${y + h} ` +
  `H${x + r} A${r} ${r} 0 0 1 ${x} ${y + h - r} ` +
  `V${y + r} A${r} ${r} 0 0 1 ${x + r} ${y} Z`;

// --- one print, in its own coordinates (centre at 0,0) ---------------------------
// Instant-film proportions: an even border on three sides and a deep one at
// the bottom, where you would write on it.
const PW = 400;
const PH = 480;
const BORDER = 30;
const CHIN = 100;
const FRAME = rr(-PW / 2, -PH / 2, PW, PH, 26);
const WIN = { x: -PW / 2 + BORDER, y: -PH / 2 + BORDER, w: PW - 2 * BORDER, h: PH - BORDER - CHIN };
const WINDOW = rr(WIN.x, WIN.y, WIN.w, WIN.h, 8);
const WIN_BOTTOM = WIN.y + WIN.h;

// The landscape, inside the window: far hills, near hills, a sun.
const FAR_HILLS =
  `M${WIN.x} ${WIN_BOTTOM - 120} Q${WIN.x + 100} ${WIN_BOTTOM - 250} ${WIN.x + 210} ${WIN_BOTTOM - 150} ` +
  `T${WIN.x + WIN.w} ${WIN_BOTTOM - 170} V${WIN_BOTTOM} H${WIN.x} Z`;
const NEAR_HILLS =
  `M${WIN.x} ${WIN_BOTTOM - 60} Q${WIN.x + 90} ${WIN_BOTTOM - 140} ${WIN.x + 190} ${WIN_BOTTOM - 80} ` +
  `T${WIN.x + WIN.w} ${WIN_BOTTOM - 95} V${WIN_BOTTOM} H${WIN.x} Z`;
const SUN = { cx: WIN.x + WIN.w - 95, cy: WIN.y + 95, r: 44 };

// --- the stack ---------------------------------------------------------------------
// Back prints peek out above and to the sides; the front one is barely tilted.
const PLACEMENT = {
  left: 'translate(452 492) rotate(-15)',
  right: 'translate(574 488) rotate(13)',
  front: 'translate(512 530) rotate(-3)',
};

const defs = `
  <linearGradient id="ground" x1="0" y1="0" x2="1" y2="1">
    <stop offset="0" stop-color="${VIOLET_LIGHT}"/><stop offset="1" stop-color="${VIOLET_DEEP}"/>
  </linearGradient>
  <radialGradient id="glow" cx="0.22" cy="0.16" r="0.75">
    <stop offset="0" stop-color="#ffffff" stop-opacity="0.32"/>
    <stop offset="1" stop-color="#ffffff" stop-opacity="0"/>
  </radialGradient>
  <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="#b8acff"/><stop offset="0.75" stop-color="#e9c6f2"/><stop offset="1" stop-color="#ffd3e3"/>
  </linearGradient>
  <linearGradient id="far" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="#9d8df8"/><stop offset="1" stop-color="#8371f2"/>
  </linearGradient>
  <linearGradient id="near" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="#5b46de"/><stop offset="1" stop-color="#3d2cb8"/>
  </linearGradient>
  <linearGradient id="faded" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="#d9d2ff"/><stop offset="1" stop-color="#b9adf9"/>
  </linearGradient>
  <radialGradient id="sunGlow" cx="0.5" cy="0.5" r="0.5">
    <stop offset="0" stop-color="#fff4d6" stop-opacity="0.85"/>
    <stop offset="1" stop-color="#fff4d6" stop-opacity="0"/>
  </radialGradient>
  <clipPath id="window"><path d="${WINDOW}"/></clipPath>
  <filter id="shadow" x="-30%" y="-30%" width="160%" height="160%">
    <feGaussianBlur in="SourceAlpha" stdDeviation="16"/>
    <feOffset dy="14" result="blur"/>
    <feFlood flood-color="${SHADOW}" flood-opacity="0.4"/>
    <feComposite in2="blur" operator="in"/>
    <feMerge><feMergeNode/><feMergeNode in="SourceGraphic"/></feMerge>
  </filter>`;

/** The front print's photograph, clipped to its window. */
const scene = `<g clip-path="url(#window)">
    <rect x="${WIN.x}" y="${WIN.y}" width="${WIN.w}" height="${WIN.h}" fill="url(#sky)"/>
    <circle cx="${SUN.cx}" cy="${SUN.cy}" r="${SUN.r * 2}" fill="url(#sunGlow)"/>
    <circle cx="${SUN.cx}" cy="${SUN.cy}" r="${SUN.r}" fill="#ffe29a"/>
    <path d="${FAR_HILLS}" fill="url(#far)"/>
    <path d="${NEAR_HILLS}" fill="url(#near)"/>
  </g>`;

/** A print behind: tinted paper, a faded photo with just the hills' outline. */
const backPrint = (transform, paper) => `<g transform="${transform}" filter="url(#shadow)">
    <path d="${FRAME}" fill="${paper}"/>
    <g clip-path="url(#window)">
      <rect x="${WIN.x}" y="${WIN.y}" width="${WIN.w}" height="${WIN.h}" fill="url(#faded)"/>
      <path d="${NEAR_HILLS}" fill="#a597f7"/>
    </g>
  </g>`;

const frontPrint = `<g transform="${PLACEMENT.front}" filter="url(#shadow)">
    <path d="${FRAME}" fill="#ffffff"/>
    ${scene}
    <rect x="${WIN.x}" y="${WIN_BOTTOM}" width="${WIN.w}" height="1.5" fill="#000000" fill-opacity="0.06"/>
  </g>`;

const STACK = [
  backPrint(PLACEMENT.left, '#e4defe'),
  backPrint(PLACEMENT.right, '#efebff'),
  frontPrint,
].join('\n  ');

const ground = (shape) => `${shape.replace('/>', ' fill="url(#ground)"/>')}
  ${shape.replace('/>', ' fill="url(#glow)"/>')}`;

const svg = (body, viewBox = '0 0 1024 1024') =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}">\n  <defs>${defs}\n  </defs>\n  ${body}\n</svg>\n`;

const scaled = (s, body) =>
  `<g transform="translate(512 512) scale(${s}) translate(-512 -512)">${body}</g>`;

const PLATE = rr(192, 192, 640, 640, 148);

/**
 * The rounded plate with the stack inside it, for anywhere the icon sits on
 * someone else's background: favicon, Unraid, the sign-in screen.
 */
const MARK = `<clipPath id="plate"><path d="${PLATE}"/></clipPath>
  <g clip-path="url(#plate)">
  ${ground(`<path d="${PLATE}"/>`)}
  ${scaled(0.74, STACK)}
  </g>`;

/**
 * Full-bleed, for iOS and anywhere the OS applies its own mask. Drawing a
 * rounded plate inside would give a rounded square inside a rounded square.
 */
const FULL_BLEED = `${ground('<rect width="1024" height="1024"/>')}
  ${scaled(1.02, STACK)}`;

/**
 * Android adaptive foreground. Launchers crop to a circle, squircle or
 * teardrop, and only the central 66 of 108dp is guaranteed visible — a radius
 * of 313 on this grid. The fanned stack reaches about 420 from centre at full
 * size, so 0.72 keeps every corner inside the safe zone.
 */
const ADAPTIVE_SCALE = 0.72;

/**
 * Android 13 themed icon: one colour, only its alpha matters. Overlapping
 * prints are separated by a thin gap so they do not merge into one blob.
 */
const GAP = 16;
const FRAME_GAP = rr(-PW / 2 - GAP, -PH / 2 - GAP, PW + 2 * GAP, PH + 2 * GAP, 26 + GAP);
const MONO = `<mask id="mono" maskUnits="userSpaceOnUse" x="0" y="0" width="1024" height="1024">
    <rect width="1024" height="1024" fill="#000"/>
    <g transform="${PLACEMENT.left}"><path d="${FRAME}" fill="#fff"/></g>
    <g transform="${PLACEMENT.right}"><path d="${FRAME_GAP}" fill="#000"/><path d="${FRAME}" fill="#fff"/></g>
    <g transform="${PLACEMENT.front}">
      <path d="${FRAME_GAP}" fill="#000"/>
      <path d="${FRAME}" fill="#fff"/>
      <path d="${WINDOW}" fill="#000"/>
      <g clip-path="url(#window)"><path d="${NEAR_HILLS}" fill="#fff"/></g>
      <circle cx="${SUN.cx}" cy="${SUN.cy}" r="${SUN.r}" fill="#fff"/>
    </g>
  </mask>
  ${scaled(ADAPTIVE_SCALE, '<rect width="1024" height="1024" fill="#ffffff" mask="url(#mono)"/>')}`;

// --- Android widget-picker previews ------------------------------------------------
// Shown when choosing a widget. No text: librsvg would need the right fonts,
// and the picker already labels each one. Skeleton bars stand in for words.

/** The front print's photograph on its own, stretched to fill a widget. */
const PHOTO_PREVIEW = (() => {
  const size = 440;
  return {
    size,
    markup: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}">
  <defs>${defs}
    <clipPath id="widget"><path d="${rr(0, 0, size, size, 44)}"/></clipPath>
    <linearGradient id="caption" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0.5" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity="0.55"/>
    </linearGradient>
  </defs>
  <g clip-path="url(#widget)">
    <g transform="scale(${size / WIN.w} ${size / WIN.h}) translate(${-WIN.x} ${-WIN.y})">${scene}</g>
    <rect width="${size}" height="${size}" fill="url(#caption)"/>
    <rect x="28" y="${size - 82}" width="190" height="20" rx="10" fill="#ffffff"/>
    <rect x="28" y="${size - 50}" width="120" height="14" rx="7" fill="#ffffff" fill-opacity="0.75"/>
  </g>
</svg>`,
  };
})();

const BACKUP_PREVIEW = (() => {
  const w = 660;
  const h = 260;
  return {
    w,
    h,
    markup: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}">
  <path d="${rr(0, 0, w, h, 44)}" fill="${SURFACE}"/>
  <rect x="40" y="52" width="300" height="26" rx="13" fill="#f4f4f6"/>
  <rect x="${w - 130}" y="52" width="90" height="26" rx="13" fill="${VIOLET}"/>
  <rect x="40" y="118" width="${w - 80}" height="14" rx="7" fill="#2d2d36"/>
  <rect x="40" y="118" width="${Math.round((w - 80) * 0.82)}" height="14" rx="7" fill="${VIOLET}"/>
  <rect x="40" y="172" width="230" height="18" rx="9" fill="#a1a1ad"/>
</svg>`,
  };
})();

/**
 * The landscape again, filling a w x h cell, shifted in hue so a grid of them
 * reads as several different photos.
 */
const sceneCell = (x, y, w, h, hue, radius) => `<g transform="translate(${x} ${y})">
    <clipPath id="cell-${x}-${y}"><path d="${rr(0, 0, w, h, radius)}"/></clipPath>
    <g clip-path="url(#cell-${x}-${y})" style="filter: hue-rotate(${hue}deg)">
      <g transform="scale(${w / WIN.w} ${h / WIN.h}) translate(${-WIN.x} ${-WIN.y})">${scene}</g>
    </g>
  </g>`;

const MEMORIES_PREVIEW = (() => {
  const w = 660;
  const h = 440;
  const g = 6;
  const cw = (w - g) / 2;
  const ch = (h - g) / 2;
  return {
    w,
    h,
    markup: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}">
  <defs>${defs}
    <clipPath id="widget"><path d="${rr(0, 0, w, h, 44)}"/></clipPath>
    <linearGradient id="caption" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0.6" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity="0.55"/>
    </linearGradient>
  </defs>
  <g clip-path="url(#widget)">
    <rect width="${w}" height="${h}" fill="${SURFACE}"/>
    ${sceneCell(0, 0, cw, ch, 0, 0)}
    ${sceneCell(cw + g, 0, cw, ch, 40, 0)}
    ${sceneCell(0, ch + g, cw, ch, -30, 0)}
    ${sceneCell(cw + g, ch + g, cw, ch, 80, 0)}
    <rect width="${w}" height="${h}" fill="url(#caption)"/>
    <rect x="28" y="${h - 56}" width="220" height="22" rx="11" fill="#ffffff"/>
  </g>
</svg>`,
  };
})();

const RECENT_PREVIEW = (() => {
  const w = 660;
  const h = 180;
  const pad = 16;
  const g = 12;
  const cw = (w - pad * 2 - g * 3) / 4;
  const ch = h - pad * 2;
  return {
    w,
    h,
    markup: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}">
  <defs>${defs}</defs>
  <path d="${rr(0, 0, w, h, 44)}" fill="${SURFACE}"/>
  ${[0, 1, 2, 3].map((i) => sceneCell(pad + i * (cw + g), pad, cw, ch, i * 35 - 30, 28)).join('\n  ')}
</svg>`,
  };
})();

const STATS_PREVIEW = (() => {
  const size = 440;
  const bar = (y, width, colour) => `<rect x="44" y="${y}" width="${width}" height="24" rx="12" fill="${colour}"/>`;
  return {
    size,
    markup: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}">
  <path d="${rr(0, 0, size, size, 44)}" fill="${SURFACE}"/>
  ${bar(70, 120, VIOLET)}
  ${bar(140, 280, '#f4f4f6')}
  ${bar(200, 230, '#f4f4f6')}
  ${bar(260, 190, '#a1a1ad')}
  ${bar(320, 250, '#a1a1ad')}
</svg>`,
  };
})();

// --- output ------------------------------------------------------------------------
const outputs = [];

async function png(name, markup, width, { flatten, height } = {}) {
  let image = sharp(Buffer.from(markup), { density: 400 }).resize(width, height ?? width);
  // App stores reject icons with an alpha channel.
  if (flatten) image = image.flatten({ background: flatten });
  const path = join(ROOT, name);
  mkdirSync(dirname(path), { recursive: true });
  await image.png().toFile(path);
  outputs.push(`${name} (${width}${height ? `x${height}` : ''}px)`);
}

function text(name, content) {
  const path = join(ROOT, name);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
  outputs.push(name);
}

// Sources, for the README and for anyone who wants the vector.
text('branding/platen-mark.svg', svg(MARK, '192 192 640 640'));
text('branding/platen-icon.svg', svg(FULL_BLEED));

// Unraid's Community Applications template and compose labels point at this by
// raw URL.
await png('branding/platen-mark-512.png', svg(MARK, '192 192 640 640'), 512);

// Web. The in-app logo (IconLogo) shows favicon.svg too.
text('web/public/favicon.svg', svg(MARK, '192 192 640 640'));
await png('web/public/favicon-32.png', svg(MARK, '192 192 640 640'), 32);
await png('web/public/apple-touch-icon.png', svg(FULL_BLEED), 180, { flatten: VIOLET });
// The web app manifest's icons, for installing the site as an app. The
// maskable one keeps the stack inside the central safe circle, since Android
// crops it to whatever shape the launcher uses.
await png('web/public/icon-192.png', svg(FULL_BLEED), 192, { flatten: VIOLET });
await png('web/public/icon-512.png', svg(FULL_BLEED), 512, { flatten: VIOLET });
await png(
  'web/public/icon-maskable-512.png',
  svg(`${ground('<rect width="1024" height="1024"/>')}${scaled(0.78, STACK)}`),
  512,
  { flatten: VIOLET },
);

// Mobile.
await png('mobile/assets/icon.png', svg(FULL_BLEED), 1024, { flatten: VIOLET });
await png('mobile/assets/adaptive-icon.png', svg(scaled(ADAPTIVE_SCALE, STACK)), 1024);
await png('mobile/assets/adaptive-icon-background.png', svg(ground('<rect width="1024" height="1024"/>')), 1024);
await png('mobile/assets/monochrome-icon.png', svg(MONO), 1024);
// The splash scales to the screen width with `contain`, so the mark is drawn
// small inside a large transparent canvas rather than filling it.
await png('mobile/assets/splash-icon.png', svg(scaled(0.42, MARK)), 1024);
// Shown on the sign-in screen.
await png('mobile/assets/mark.png', svg(MARK, '192 192 640 640'), 256);

// Android widget picker.
await png('mobile/assets/widget-preview-photo.png', PHOTO_PREVIEW.markup, PHOTO_PREVIEW.size);
await png('mobile/assets/widget-preview-backup.png', BACKUP_PREVIEW.markup, BACKUP_PREVIEW.w, {
  height: BACKUP_PREVIEW.h,
});
await png('mobile/assets/widget-preview-memories.png', MEMORIES_PREVIEW.markup, MEMORIES_PREVIEW.w, {
  height: MEMORIES_PREVIEW.h,
});
await png('mobile/assets/widget-preview-recent.png', RECENT_PREVIEW.markup, RECENT_PREVIEW.w, {
  height: RECENT_PREVIEW.h,
});
await png('mobile/assets/widget-preview-stats.png', STATS_PREVIEW.markup, STATS_PREVIEW.size);

console.log(`Wrote ${outputs.length} files:\n  ${outputs.join('\n  ')}`);
