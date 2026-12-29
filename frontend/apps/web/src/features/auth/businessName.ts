/**
 * The business name, remembered for the sign-in page.
 *
 * The sign-in page asks the server for it (`GET /public/regional`), but that
 * answer takes a round trip: the last name this browser saw paints the first
 * frame, so a computer greets its own clinic by name instead of flashing the product
 * name first. It is a display nicety, not data.
 */
const KEY = 'medicore.businessName';

export function rememberBusinessName(name: string | null | undefined): void {
  try {
    if (name) localStorage.setItem(KEY, name);
  } catch {
    /* Private mode or storage disabled: the page falls back to the product name. */
  }
}

export function rememberedBusinessName(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}
