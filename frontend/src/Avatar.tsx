import { botLevelLabel, type BotLevel } from "../../shared/types";
import {
  AVATARS,
  DEFAULT_AVATAR,
  UPLOADED_AVATAR_PATTERN,
} from "../../shared/avatars";
const foxColor: Record<BotLevel, string> = {
  BASIC: "var(--color-success)",
  STANDARD: "var(--color-accent)",
  ADVANCED: "var(--tile-back-edge)",
  MASTER: "var(--tile-back)",
};

export function Avatar({
  id,
  label,
  bot,
}: {
  id?: string;
  label?: string;
  bot?: BotLevel | null;
}) {
  if (bot)
    return (
      <svg
        className="profile-avatar"
        role="img"
        aria-label={label ?? botLevelLabel(bot) + "假想妖"}
        width="36"
        height="36"
        viewBox="0 0 48 48"
      >
        <circle cx="24" cy="24" r="24" fill={foxColor[bot]} />
        <path
          fill="var(--tile-face)"
          d="M7 9Q14 10 19 15Q24 14 29 15Q34 10 41 9L38 25L41 30Q33 30 26 39Q24 41 22 39Q15 30 7 30L10 25Z"
        />
        <path
          fill="var(--color-seal)"
          d="M11 14L17 17L12 21ZM37 14L31 17L36 21ZM24 17L27 21L24 26L21 21Z"
        />
        <path
          fill="var(--tile-ink)"
          d="M13 24L21 27Q16 30 13 24ZM35 24L27 27Q32 30 35 24ZM21.5 32Q24 31 26.5 32Q26 35 24 35Q22 35 21.5 32Z"
        />
      </svg>
    );
  const uploaded = !!id && UPLOADED_AVATAR_PATTERN.test(id);
  const avatar =
    AVATARS.find((a) => a.id === id) ??
    AVATARS.find((a) => a.id === DEFAULT_AVATAR)!;
  return (
    <img
      className="profile-avatar"
      src={
        (import.meta.env?.BASE_URL ?? "/") +
        (uploaded ? "api/v2/avatars/" + id : "avatars/" + avatar.id + ".svg")
      }
      alt={label ?? (uploaded ? "自定义头像" : avatar.name + "头像")}
      onError={(e) => {
        const fallback =
          (import.meta.env?.BASE_URL ?? "/") +
          "avatars/" +
          DEFAULT_AVATAR +
          ".svg";
        if (!e.currentTarget.src.endsWith(fallback))
          e.currentTarget.src = fallback;
      }}
      width="36"
      height="36"
    />
  );
}
