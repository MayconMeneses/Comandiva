import { existsSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";

it("cardápio de exemplo: toda foto citada existe no projeto", () => {
  const photos = [...readFileSync("scripts/seed.ts", "utf8").matchAll(/imageUrl: "([^"]+)"/g)].map(match => match[1]!);
  expect(photos.length).toBeGreaterThan(0);
  expect(photos.filter(photo => !existsSync(`client/public${photo}`))).toEqual([]);
});
