/** localStorage can throw (private mode, quota, home-screen quirks). Never let it. */
export function load(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch (_) {
    return null;
  }
}

export function save(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch (_) {
    /* ignore */
  }
}
