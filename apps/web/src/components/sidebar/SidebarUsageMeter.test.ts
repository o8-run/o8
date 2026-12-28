import { describe, expect, it } from "vite-plus/test";

import type { LimitPoolWindow } from "@oper8/shared/usageLimits";

import { geminiWindows, usageCountdown, usageRingPath } from "./SidebarUsageMeter";

describe("usage ring", () => {
  it("draws a quarter, a long arc and a full turn from twelve o'clock", () => {
    expect(usageRingPath(9, 0.25)).toBe("M12 3 A9 9 0 0 1 21.00 12.00");
    expect(usageRingPath(9, 0.75)).toBe("M12 3 A9 9 0 1 1 3.00 12.00");
    expect(usageRingPath(9, 4)).toBe("M12 3 A9 9 0 1 1 12 21 A9 9 0 1 1 12 3");
  });
});

describe("usage countdown", () => {
  it("reads in the two largest units", () => {
    expect(usageCountdown(3 * 86_400_000 + 4 * 3_600_000)).toBe("3d 4h");
    expect(usageCountdown(2 * 3_600_000 + 10 * 60_000)).toBe("2h 10m");
    expect(usageCountdown(12 * 60_000)).toBe("12m");
  });
});

describe("Gemini rows", () => {
  it("keeps Antigravity's Gemini session and weekly windows by their window", () => {
    const window = (id: string, kind: LimitPoolWindow["kind"], label: string) =>
      ({ id, kind, label }) as LimitPoolWindow;
    const rows = geminiWindows([
      window("3p-5h", "session", "Claude and GPT session"),
      window("gemini-5h", "session", "Session"),
      window("gemini-weekly", "weekly", "Weekly"),
    ]);
    expect(rows.map((row) => [row.id, row.label])).toEqual([
      ["gemini-5h", "Session"],
      ["gemini-weekly", "Weekly"],
    ]);
    // Labels from before the server named Gemini's windows plainly.
    expect(
      geminiWindows([window("gemini-5h", "session", "Gemini Models · 5-hour")]).map(
        (row) => row.label,
      ),
    ).toEqual(["5-hour"]);
  });
});
