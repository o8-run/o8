import { assert, describe, it } from "@effect/vitest";
import { matchSensitiveApp } from "@oper8/shared/o8/sensitive-apps";

import { evaluateComputerUseGuard } from "./SensitiveApps.ts";

describe("o8ComputerUse SensitiveApps guard", () => {
  it("blocks macOS Passwords, Keychain, password managers, and localized auth prompts", () => {
    assert.isNotNull(matchSensitiveApp("Passwords"));
    assert.isNotNull(matchSensitiveApp("com.apple.Passwords"));
    assert.isNotNull(matchSensitiveApp("1Password"));
    assert.isNotNull(matchSensitiveApp("Keychain Access"));
    assert.isNotNull(matchSensitiveApp("SecurityAgent"));
    assert.isNotNull(matchSensitiveApp("Passwörter"));
    assert.isNotNull(matchSensitiveApp("パスワード"));
    assert.isNull(matchSensitiveApp("Finder"));
    assert.isNull(matchSensitiveApp("Figma"));
  });

  it("blocks when disabled or using coordinates without coordinate fallback enabled", () => {
    assert.isNotNull(
      evaluateComputerUseGuard({
        enabled: false,
        allowCoordinateFallback: false,
        app: "Finder",
        elementIndex: 1,
      }),
    );
    assert.isNotNull(
      evaluateComputerUseGuard({
        enabled: true,
        allowCoordinateFallback: false,
        app: "Finder",
        x: 100,
        y: 200,
      }),
    );
    assert.isNull(
      evaluateComputerUseGuard({
        enabled: true,
        allowCoordinateFallback: false,
        app: "Finder",
        elementIndex: 3,
      }),
    );
    assert.isNull(
      evaluateComputerUseGuard({
        enabled: true,
        allowCoordinateFallback: true,
        app: "Finder",
        x: 100,
        y: 200,
      }),
    );
  });

  it("never clicks or types in oper8 itself, where the person says yes", () => {
    const guard = (app: string, action: boolean) =>
      evaluateComputerUseGuard({
        enabled: true,
        allowCoordinateFallback: true,
        app,
        action,
        elementIndex: 1,
      });
    for (const app of ["oper8", "run.o8.oper8", "run.o8.oper8", "oper8 (Beta)", "run.o8.oper8"]) {
      assert.isNotNull(guard(app, true));
      assert.isNull(guard(app, false));
    }
  });

  it("does not let coordinates ride along with an element", () => {
    assert.isNotNull(
      evaluateComputerUseGuard({
        enabled: true,
        allowCoordinateFallback: false,
        app: "Finder",
        elementIndex: 3,
        x: 100,
        y: 200,
      }),
    );
  });
});
