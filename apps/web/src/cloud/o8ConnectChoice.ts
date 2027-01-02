/** When true, the app contacts nothing of ours until the person turns Connect on in Settings. */
const ASKS_FIRST: boolean = true;
const CHOICE_KEY = "oper8:connect-turned-on";

export const connectAsksFirst = () => ASKS_FIRST;

export function connectIsTurnedOn(): boolean {
  if (!ASKS_FIRST) return true;
  try {
    return window.localStorage.getItem(CHOICE_KEY) === "1";
  } catch {
    return false;
  }
}

/** The sign-in code loads before React does, so the choice needs a fresh start of the page. */
export function turnConnect(on: boolean): void {
  if (on) window.localStorage.setItem(CHOICE_KEY, "1");
  else window.localStorage.removeItem(CHOICE_KEY);
  window.location.reload();
}
