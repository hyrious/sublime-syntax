import { expect, it } from "vitest";
import { thumbGeometry } from "../site/editor-scrollbars.ts";

it("hides scrollbars without overflow or usable track space", () => {
  expect(thumbGeometry(100, 100, 0, 96)).toBeNull();
  expect(thumbGeometry(0, 100, 0, 0)).toBeNull();
  expect(thumbGeometry(20, 100, 0, 16)).toBeNull();
});

it("keeps the thumb proportional and maps drag positions back to scroll offsets", () => {
  const thumb = thumbGeometry(200, 400, 100, 196)!;
  expect(thumb.size).toBe(98);
  expect(thumb.position).toBe(49);
  expect(thumb.position / thumb.scale).toBe(100);
});

it("keeps a minimum drag target and clamps overscroll at both ends", () => {
  expect(thumbGeometry(100, 10000, -10, 96)!.position).toBe(0);
  const thumb = thumbGeometry(100, 10000, 10001, 96)!;
  expect(thumb.size).toBe(24);
  expect(thumb.position + thumb.size).toBe(96);
});
