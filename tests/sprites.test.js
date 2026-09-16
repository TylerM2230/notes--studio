// tests/sprites.test.js
// Guards the hand-authored pixel grids: ragged rows or a stray character would
// otherwise show up only as a visually broken sticker.

import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { SPRITES, SPRITE_NAMES, PALETTE, spriteSize, spriteDataUri } from "../src/sprites.js";

describe("sprite grids", () => {
  for (const name of SPRITE_NAMES) {
    test(`${name} is a solid rectangle`, () => {
      const grid = SPRITES[name];
      assert.ok(grid.length > 0, `${name} is empty`);
      const width = grid[0].length;
      grid.forEach((row, y) => {
        assert.equal(row.length, width, `${name} row ${y} is ${row.length} wide, expected ${width}`);
      });
    });

    test(`${name} uses only defined palette characters`, () => {
      const unknown = new Set();
      for (const row of SPRITES[name]) {
        for (const ch of row) {
          if (ch !== "." && !PALETTE[ch]) unknown.add(ch);
        }
      }
      assert.deepEqual([...unknown], [], `${name} uses undefined colours`);
    });

    test(`${name} has something drawn`, () => {
      const filled = SPRITES[name].join("").replace(/\./g, "").length;
      assert.ok(filled > 8, `${name} has only ${filled} pixels`);
    });

    test(`${name} describes its own size`, () => {
      const size = spriteSize(name);
      assert.equal(size.height, SPRITES[name].length);
      assert.equal(size.width, SPRITES[name][0].length);
    });
  }
});

test("an unknown sprite name is reported as missing rather than throwing", () => {
  assert.equal(spriteSize("nope"), null);
  assert.equal(spriteDataUri("nope"), "");
});

test("spriteDataUri produces an inline SVG data URI", () => {
  const uri = spriteDataUri("heart", { scale: 2 });
  assert.ok(uri.startsWith("data:image/svg+xml,"));
  assert.ok(!uri.includes("#"), "a raw # would truncate the data URI");

  const svg = decodeURIComponent(uri.slice("data:image/svg+xml,".length));
  assert.ok(svg.startsWith("<svg"));
  assert.ok(svg.includes('shape-rendering="crispEdges"'));
});
