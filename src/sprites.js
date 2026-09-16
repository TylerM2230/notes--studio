// sprites.js
// Pixel-art stickers, defined as character grids and rendered as crisp SVG.
//
// The app's visual language comes from a sticker sheet: chunky 1-bit outlines,
// flat bright fills, and hard edges. Authoring them as grids keeps them
// editable (they are readable in source), scalable, themeable through the
// palette, and free of binary assets — so the app stays a single static bundle
// that works offline.
//
//   sprite("heart", { scale: 2 })
//
// Each row of a grid must be the same width; `tests/sprites.test.js` enforces
// that, along with every character having a colour.

import { svgEl } from "./dom.js";

// Palette characters shared by every sprite. A sprite may override any entry
// per call, and passing an explicit `null` drops that colour entirely (used to
// draw an "empty" outline-only sticker).
export const PALETTE = {
  K: "#241b3d", // outline
  W: "#ffffff",
  L: "#ded7f5", // pale lavender (metal, clouds)
  G: "#9aa0b5", // mid grey
  Y: "#f7d24b", // yellow
  y: "#d9a92e", // dark yellow (shadow side)
  R: "#e8443a", // red
  P: "#ff9ec4", // pink
  p: "#e0568f", // deep pink (shadow side)
  B: "#6aa9f0", // sky blue
  M: "#7bc86c", // mint green
  m: "#3f9b4f", // deep green (shadow side)
  N: "#a9713a", // brown
  C: "#f7e9c9", // cream
  V: "#8b5cf6", // violet
};

// Nothing here is drawn at scale 1. A 1-pixel outline at 1:1 is just a thin
// antialiased line; at 2:1 it reads as pixel art, which is the whole point.
// Grids are therefore kept small and chunky so scale 2 lands on a sane icon
// size. Every sprite below is rendered at a whole-number scale.
export const SPRITES = {
  // --- pointers ------------------------------------------------------------
  cursorArrow: [
    "K.......",
    "KK......",
    "KWK.....",
    "KWWK....",
    "KWWWK...",
    "KWWWWK..",
    "KWWWWWK.",
    "KWWWWWWK",
    "KWWWWWK.",
    "KWKWWWK.",
    "KK.KWWK.",
    "...KWWK.",
  ],

  handCursor: [
    "...KKK...",
    "..KWWWK..",
    "..KWWWK..",
    "..KWWWK..",
    "..KWWWK..",
    "KKKWWWKKK",
    "KWWWWWWWK",
    "KWWWWWWWK",
    "KWWWWWWWK",
    ".KWWWWWWK",
    ".KWWWWWWK",
    "..KKKKK..",
  ],

  // --- marks ---------------------------------------------------------------
  heart: [
    ".KK...KK...",
    "KWWK.KRRK..",
    "KWWWKRRRRK.",
    "KWWKRRRRRRK",
    "KWKRRRRRRRK",
    "KKRRRRRRRK.",
    ".KRRRRRRK..",
    "..KRRRRK...",
    "...KRRK....",
    "....KK.....",
  ],

  star: [
    "......K......",
    ".....KYK.....",
    ".....KYK.....",
    "KKKKKYYYKKKKK",
    "KYYYYYYYYYYYK",
    ".KYYYYYYYYYK.",
    "..KYYYYYYYK..",
    "..KYYYYYYYK..",
    ".KYYYK.KYYYK.",
    ".KYYK...KYYK.",
    "KYYK.....KYYK",
    "KKK.......KKK",
  ],

  // --- objects -------------------------------------------------------------
  folder: [
    ".KKKK........",
    "KYYYYK.......",
    "KYYYYKKKKKKK.",
    "KYYYYYYYYYYYK",
    "KYYYYYYYYYYYK",
    "KYYYYYYYYYYYK",
    "KYYYYYYYYYYYK",
    "KYYYYYYYYYYYK",
    "KyyyyyyyyyyyK",
    ".KKKKKKKKKKKK",
  ],

  sliders: [
    ".KK...KK..",
    ".KK...KK..",
    "KKKK..KK..",
    "KKKK..KK..",
    ".KK...KK..",
    ".KK...KK..",
    ".KK...KK..",
    ".KK..KKKK.",
    ".KK..KKKK.",
    ".KK...KK..",
    ".KK...KK..",
    ".KK...KK..",
  ],

  cd: [
    "...KKKKK...",
    ".KKLLLLLKK.",
    "KKLLWWLLLKK",
    "KLLWLLLLLLK",
    "KLLLLLGGGLK",
    "KLLLLGGGGLK",
    "KLLLLGGGGLK",
    "KLLLLLGGGLK",
    "KLLWLLLLLLK",
    "KKLLWWLLLKK",
    ".KKLLLLLKK.",
    "...KKKKK...",
  ],

  mushroom: [
    "...KKKKKKK...",
    "..KRRRRRRRK..",
    ".KRWWRRRRRRK.",
    "KRWWRRRRRRRRK",
    "KRRRRRRRRRRRK",
    "KRRRWWWRRRRRK",
    ".KRRWWWRRRRK.",
    "..KKKKKKKKK..",
    "...KCCCCCK...",
    "...KCCCCCK...",
    "...KCCCCCK...",
    "...KCCCCCK...",
    "...KKKKKKK...",
  ],

  // --- scenery -------------------------------------------------------------
  cloud: [
    "......KKKK........",
    "....KKLLLLKK......",
    "...KLLLLLLLLK.....",
    "..KLLLLLLLLLLKKK..",
    ".KLLLLLLLLLLLLLLK.",
    "KLLLLLLLLLLLLLLLLK",
    "KLLLLLLLLLLLLLLLLK",
    ".KKKKKKKKKKKKKKKK.",
  ],

  bush: [
    ".....KKK....KKK.....",
    "...KKMMMKKKKMMMK....",
    "..KMMMMMMMMMMMMMMK..",
    ".KMMMMMMMMMMMMMMMMK.",
    "KMMMMMMMMMMMMMMMMMMK",
    "KMMMMMMMMMMMMMMMMMMK",
    "KmmmmmmmmmmmmmmmmmmK",
    ".KKKKKKKKKKKKKKKKKK.",
  ],

  flower: [
    "....KKK.....KKK.....",
    "..KKPPPKKKKKVVVK....",
    ".KPPPPPPPPPPPPVVVK..",
    "KPPPPPPPPPPPPPPPVVK.",
    "KPPPPPPPPPPPPPPPPPVK",
    "KPPPPPPPPPPPPPPPPPVK",
    "KppppppppppppppppppK",
    ".KKKKKKKKKKKKKKKKKK.",
  ],

  // --- animals -------------------------------------------------------------
  rabbit: [
    "..KK......KK..",
    ".KNNK....KNNK.",
    ".KNNK....KNNK.",
    ".KNNK....KNNK.",
    ".KNNKKKKKKNNK.",
    "..KNNNNNNNNNK.",
    ".KNNWNNNNWNNK.",
    ".KNNWNNNNWNNK.",
    ".KNNNNKNNNNNK.",
    ".KNNNNNNNNNNK.",
    "..KNNNNNNNNK..",
    ".KCNNNNNNNNCK.",
    ".KCCNNNNNNCCK.",
    ".KCCCCCCCCCCK.",
    "..KKKKKKKKKK..",
  ],

  // --- transport controls --------------------------------------------------
  play: [
    ".KK.........",
    ".KYK........",
    ".KYYK.......",
    ".KYYYK......",
    ".KYYYYK.....",
    ".KYYYYYK....",
    ".KYYYYYYK...",
    ".KYYYYYYK...",
    ".KYYYYYK....",
    ".KYYYYK.....",
    ".KYYYK......",
    ".KYYK.......",
    ".KYK........",
    ".KK.........",
  ],

  pause: [
    ".KKKK..KKKK.",
    ".KYYK..KYYK.",
    ".KYYK..KYYK.",
    ".KYYK..KYYK.",
    ".KYYK..KYYK.",
    ".KYYK..KYYK.",
    ".KYYK..KYYK.",
    ".KYYK..KYYK.",
    ".KYYK..KYYK.",
    ".KYYK..KYYK.",
    ".KYYK..KYYK.",
    ".KYYK..KYYK.",
    ".KYYK..KYYK.",
    ".KKKK..KKKK.",
  ],

  mic: [
    "..KKKKK..",
    ".KLLLLLK.",
    ".KLLLLLK.",
    ".KLLLLLK.",
    ".KLLLLLK.",
    ".KLLLLLK.",
    "..KKKKK..",
    "...KLK...",
    "...KLK...",
    ".KKKKKKK.",
  ],
};

export const SPRITE_NAMES = Object.keys(SPRITES);

function colorOf(colors, palette, ch) {
  if (Object.prototype.hasOwnProperty.call(colors, ch)) return colors[ch];
  if (Object.prototype.hasOwnProperty.call(palette, ch)) return palette[ch];
  return PALETTE[ch];
}

// Builds an <svg> of 1-unit-tall rectangles, merging horizontal runs of the
// same colour so a 20x8 sprite is a handful of nodes rather than 160.
export function sprite(name, { scale = 2, colors = {}, palette = PALETTE, className = "" } = {}) {
  const grid = SPRITES[name];
  if (!grid) return null;

  const height = grid.length;
  const width = grid[0].length;

  const svg = svgEl("svg", {
    class: `sprite sprite-${name}${className ? ` ${className}` : ""}`,
    viewBox: `0 0 ${width} ${height}`,
    width: width * scale,
    height: height * scale,
    "aria-hidden": "true",
    focusable: "false",
    "shape-rendering": "crispEdges",
  });

  for (let y = 0; y < height; y++) {
    const row = grid[y];
    let x = 0;
    while (x < width) {
      const color = colorOf(colors, palette, row[x]);
      if (!color) {
        x += 1;
        continue;
      }
      let run = 1;
      while (x + run < width && colorOf(colors, palette, row[x + run]) === color) run += 1;
      svg.appendChild(svgEl("rect", { x, y, width: run, height: 1, fill: color }));
      x += run;
    }
  }

  return svg;
}

// Renders a sprite to a data URI so it can be used as a CSS cursor.
export function spriteDataUri(name, { scale = 2, colors = {} } = {}) {
  const grid = SPRITES[name];
  if (!grid) return "";
  const height = grid.length;
  const width = grid[0].length;

  const rects = [];
  for (let y = 0; y < height; y++) {
    const row = grid[y];
    let x = 0;
    while (x < width) {
      const color = colorOf(colors, PALETTE, row[x]);
      if (!color) {
        x += 1;
        continue;
      }
      let run = 1;
      while (x + run < width && colorOf(colors, PALETTE, row[x + run]) === color) run += 1;
      rects.push(`<rect x="${x}" y="${y}" width="${run}" height="1" fill="${color}"/>`);
      x += run;
    }
  }

  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width * scale}" height="${height * scale}" ` +
    `viewBox="0 0 ${width} ${height}" shape-rendering="crispEdges">${rects.join("")}</svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

export function spriteSize(name) {
  const grid = SPRITES[name];
  if (!grid) return null;
  return { width: grid[0].length, height: grid.length };
}
