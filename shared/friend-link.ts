/** UIDs start at 100000 and only grow, so a UID is six or more digits. */
export const UID_PATTERN = /^[1-9]\d{5,14}$/;

/**
 * Read a shared `?friend=` link or typed text. A UID comes back as `uid`;
 * a pre-v4.4 friend-code link comes back as `legacy` so the page can explain
 * that codes are retired instead of failing.
 */
export function readFriendInput(
  text: string,
): { uid: number } | { legacy: true } | null {
  let raw = text.trim();
  const fromLink = raw.match(/[?&]friend=([^&#\s]+)/);
  if (fromLink)
    try {
      raw = decodeURIComponent(fromLink[1]);
    } catch {
      return null;
    }
  raw = raw.replace(/\s/g, "");
  if (UID_PATTERN.test(raw)) return { uid: Number(raw) };
  if (/^[23456789A-Z]{4}-?[23456789A-Z]{4}-?[23456789A-Z]{4}$/i.test(raw))
    return { legacy: true };
  return null;
}
export const friendLink = (base: string, uid: number) =>
  base.replace(/\/$/, "") + "/?friend=" + uid;
