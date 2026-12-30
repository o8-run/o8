import { expect, it } from "vite-plus/test";

import { isNear, roomFor } from "./cardSteps";

it("holds a card's step while the zoom rocks around a limit, and lets it grow back past the margin", () => {
  const chat = { w: 600, h: 680 };
  const rocked = (limit: number) => {
    let room = roomFor(chat, limit * 1.1);
    return [0.99, 1.01, 0.99, 1.05, 1.07].map((by) => (room = roomFor(chat, limit * by, room)));
  };
  expect(rocked(320 / 600)).toEqual(["text", "text", "text", "text", "all"]);
  expect(rocked(200 / 600)).toEqual(["line", "line", "line", "line", "text"]);
  expect(rocked(110 / 600)).toEqual(["name", "name", "name", "name", "line"]);

  let near = true;
  expect([0.64, 0.66, 0.68, 0.7].map((zoom) => (near = isNear(zoom, near)))).toEqual([
    false,
    false,
    false,
    true,
  ]);
});
