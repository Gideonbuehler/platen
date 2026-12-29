// Generates every Platen icon asset, and the Android widget-picker previews,
// from one set of coordinates.
//
//   npm run brand
//
// The mark is a P whose bowl closes round a white dot, the way a barrel closes
// round a lens: one lavender stroke on the app's dark aurora. It is one shape so
// that it still reads at the size of a browser tab.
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
const LAVENDER = '#c9bcff';
const VIOLET_STRONG = '#7a5cf5';
const NIGHT = '#171030';
const SURFACE = '#141418';

/** Rounded rectangle as a path. */
const rr = (x, y, w, h, r) =>
  `M${x + r} ${y} H${x + w - r} A${r} ${r} 0 0 1 ${x + w} ${y + r} ` +
  `V${y + h - r} A${r} ${r} 0 0 1 ${x + w - r} ${y + h} ` +
  `H${x + r} A${r} ${r} 0 0 1 ${x} ${y + h - r} ` +
  `V${y + r} A${r} ${r} 0 0 1 ${x + r} ${y} Z`;

// --- the photograph in the widget previews, in its own coordinates (centre at 0,0) ---------------------------
// Instant-film proportions: an even border on three sides and a deep one at
// the bottom, where you would write on it.
const PW = 400;
const PH = 480;
const BORDER = 30;
const CHIN = 100;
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

// --- the mark -----------------------------------------------------------------------
// Drawn with the lens at the bowl's centre, then moved so the whole letter
// (stem and bowl together) sits in the middle of the tile.
const STROKE = 104;
const BOWL = { cx: 554, cy: 430, r: 182 };
const LETTER = `M${BOWL.cx - BOWL.r} 796 V${BOWL.cy} a${BOWL.r} ${BOWL.r} 0 1 1 ${BOWL.r} ${BOWL.r}`;
const mark = (stroke, lens) => `<g transform="translate(-40 -10)">
    <path d="${LETTER}" fill="none" stroke="${stroke}" stroke-width="${STROKE}" stroke-linecap="round"/>
    <circle cx="${BOWL.cx}" cy="${BOWL.cy}" r="62" fill="${lens}"/>
  </g>`;
const LETTERMARK = mark('url(#letter)', '#ffffff');

const defs = `
  <radialGradient id="ground" cx="0.25" cy="0.1" r="1.1">
    <stop offset="0" stop-color="#3a2a78"/><stop offset="0.55" stop-color="${NIGHT}"/><stop offset="1" stop-color="#0b0814"/>
  </radialGradient>
  <linearGradient id="letter" x1="0" y1="0" x2="1" y2="1">
    <stop offset="0" stop-color="${LAVENDER}"/><stop offset="1" stop-color="${VIOLET_STRONG}"/>
  </linearGradient>
  <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="#b8acff"/><stop offset="0.75" stop-color="#e9c6f2"/><stop offset="1" stop-color="#ffd3e3"/>
  </linearGradient>
  <linearGradient id="far" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="#9d8df8"/><stop offset="1" stop-color="#8371f2"/>
  </linearGradient>
  <linearGradient id="near" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="#5b46de"/><stop offset="1" stop-color="#3d2cb8"/>
  </linearGradient>
  <radialGradient id="sunGlow" cx="0.5" cy="0.5" r="0.5">
    <stop offset="0" stop-color="#fff4d6" stop-opacity="0.85"/>
    <stop offset="1" stop-color="#fff4d6" stop-opacity="0"/>
  </radialGradient>
  <clipPath id="window"><path d="${WINDOW}"/></clipPath>`;

/** The landscape, clipped to its window. */
const scene = `<g clip-path="url(#window)">
    <rect x="${WIN.x}" y="${WIN.y}" width="${WIN.w}" height="${WIN.h}" fill="url(#sky)"/>
    <circle cx="${SUN.cx}" cy="${SUN.cy}" r="${SUN.r * 2}" fill="url(#sunGlow)"/>
    <circle cx="${SUN.cx}" cy="${SUN.cy}" r="${SUN.r}" fill="#ffe29a"/>
    <path d="${FAR_HILLS}" fill="url(#far)"/>
    <path d="${NEAR_HILLS}" fill="url(#near)"/>
  </g>`;

const GROUND = '<rect width="1024" height="1024" fill="url(#ground)"/>';

const svg = (body, viewBox = '0 0 1024 1024') =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}">\n  <defs>${defs}\n  </defs>\n  ${body}\n</svg>\n`;

const scaled = (s, body) =>
  `<g transform="translate(512 512) scale(${s}) translate(-512 -512)">${body}</g>`;

/**
 * Full-bleed, for iOS and anywhere the OS applies its own mask. Drawing a
 * rounded tile inside would give a rounded square inside a rounded square.
 */
const FULL_BLEED = `${GROUND}
  ${LETTERMARK}`;

/** The same with its own rounded corners, for anywhere that applies none. */
const MARK = `<clipPath id="tile"><path d="${rr(0, 0, 1024, 1024, 236)}"/></clipPath>
  <g clip-path="url(#tile)">${FULL_BLEED}</g>`;

/**
 * Android adaptive foreground. Launchers crop to a circle, squircle or
 * teardrop, and only the central 66 of 108dp is guaranteed visible: a radius
 * of 313 on this grid. The foot of the stem is the furthest point, about 360
 * from the centre, so 0.8 keeps all of it inside.
 */
const ADAPTIVE_SCALE = 0.8;

/** Android 13 themed icon: one colour, only its alpha matters. */
const MONO = scaled(ADAPTIVE_SCALE, mark('#ffffff', '#ffffff'));

// --- Android widget-picker previews ------------------------------------------------
// Shown when choosing a widget. No text: librsvg would need the right fonts,
// and the picker already labels each one. Skeleton bars stand in for words.

/** The landscape, stretched to fill a widget. */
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
text('branding/platen-mark.svg', svg(MARK));
text('branding/platen-icon.svg', svg(FULL_BLEED));

// Unraid's Community Applications template and compose labels point at this by
// raw URL.
await png('branding/platen-mark-512.png', svg(MARK), 512);

// Web.
text('web/public/favicon.svg', svg(MARK));
await png('web/public/favicon-32.png', svg(MARK), 32);
await png('web/public/apple-touch-icon.png', svg(FULL_BLEED), 180, { flatten: NIGHT });
// The web app manifest's icons, for installing the site as an app. The
// maskable one keeps the mark inside the central safe circle, since Android
// crops it to whatever shape the launcher uses.
await png('web/public/icon-192.png', svg(FULL_BLEED), 192, { flatten: NIGHT });
await png('web/public/icon-512.png', svg(FULL_BLEED), 512, { flatten: NIGHT });
await png(
  'web/public/icon-maskable-512.png',
  svg(`${GROUND}${scaled(0.86, LETTERMARK)}`),
  512,
  { flatten: NIGHT },
);

// Mobile.
await png('mobile/assets/icon.png', svg(FULL_BLEED), 1024, { flatten: NIGHT });
await png('mobile/assets/adaptive-icon.png', svg(scaled(ADAPTIVE_SCALE, LETTERMARK)), 1024);
await png('mobile/assets/adaptive-icon-background.png', svg(GROUND), 1024);
await png('mobile/assets/monochrome-icon.png', svg(MONO), 1024);
// The splash scales to the screen width with `contain`, so the mark is drawn
// small inside a large transparent canvas rather than filling it.
await png('mobile/assets/splash-icon.png', svg(scaled(0.26, MARK)), 1024);
// Shown on the sign-in screen.
await png('mobile/assets/mark.png', svg(MARK), 256);

// Desktop. The tray's are cropped close: at 16 pixels the margin is wasted.
await png('desktop/assets/icon.png', svg(MARK), 512);
await png('desktop/assets/tray.png', svg(`${scaled(1.45, LETTERMARK)}`), 16);
await png('desktop/assets/tray@2x.png', svg(`${scaled(1.45, LETTERMARK)}`), 32);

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
