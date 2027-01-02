import { matchSensitiveApp } from "@oper8/shared/o8/sensitive-apps";

/** oper8 and the app it is built from, by the names and ids their windows go by. */
const OWN_APP = /^(?:oper8|oper8[\s-]*code)\b|^(?:ai\.o8\.|run\.o8\.|com\.oper8\.)/i;

export function evaluateComputerUseGuard(input: {
  readonly enabled: boolean;
  readonly allowCoordinateFallback: boolean;
  readonly app?: string;
  /** A click or a keystroke, as opposed to a look. */
  readonly action?: boolean;
  readonly x?: number;
  readonly y?: number;
  readonly elementIndex?: number;
}): string | null {
  if (!input.enabled) {
    return "Desktop computer use is turned off. Enable it in Settings → Tools.";
  }
  if (input.app !== undefined) {
    const blocked = matchSensitiveApp(input.app);
    if (blocked !== null) return blocked;
    if (input.action === true && OWN_APP.test(input.app.trim())) {
      return "Computer use never clicks or types in oper8 itself, where the person says yes to what agents do.";
    }
  }
  const usesCoordinates = input.x !== undefined || input.y !== undefined;
  if (usesCoordinates && !input.allowCoordinateFallback) {
    return "Coordinate clicking is disabled. Pass elementIndex from o8_computer_get_app_state or enable coordinate fallback in Settings → Tools.";
  }
  return null;
}
