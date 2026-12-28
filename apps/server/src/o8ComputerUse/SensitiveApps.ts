import { matchSensitiveApp } from "@oper8/shared/o8/sensitive-apps";

export function evaluateComputerUseGuard(input: {
  readonly enabled: boolean;
  readonly allowCoordinateFallback: boolean;
  readonly app?: string;
  readonly x?: number;
  readonly y?: number;
  readonly elementIndex?: number;
}): string | null {
  if (!input.enabled) {
    return "Desktop computer use is turned off. Enable it in Settings → oper8.";
  }
  if (input.app !== undefined) {
    const blocked = matchSensitiveApp(input.app);
    if (blocked !== null) return blocked;
  }
  const usesCoordinates = input.x !== undefined || input.y !== undefined;
  if (usesCoordinates && input.elementIndex === undefined && !input.allowCoordinateFallback) {
    return "Coordinate clicking is disabled. Pass elementIndex from o8_computer_get_app_state or enable coordinate fallback in Settings → oper8.";
  }
  return null;
}
