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
});
