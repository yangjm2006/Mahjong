import { botLevelLabel, type BotLevel } from "../../shared/types";
import {
  AVATARS,
  DEFAULT_AVATAR,
  UPLOADED_AVATAR_PATTERN,
} from "../../shared/avatars";

const botAvatars: Record<BotLevel, string> = {
  BASIC: "fox-1.svg",
  STANDARD: "fox-3.svg",
  ADVANCED: "fox-6.svg",
  MASTER: "fox-9.svg",
};
const base = import.meta.env?.BASE_URL ?? "/";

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
      <img
        className="profile-avatar"
        src={base + "avatars/bots/" + botAvatars[bot]}
        alt={label ?? botLevelLabel(bot) + "假想妖"}
        width="36"
        height="36"
      />
    );
  const uploaded = !!id && UPLOADED_AVATAR_PATTERN.test(id);
  const avatar =
    AVATARS.find((a) => a.id === id) ??
    AVATARS.find((a) => a.id === DEFAULT_AVATAR)!;
  return (
    <img
      className="profile-avatar"
      src={
        base +
        (uploaded ? "api/v2/avatars/" + id : "avatars/" + avatar.id + ".svg")
      }
      alt={label ?? (uploaded ? "自定义头像" : avatar.name + "头像")}
      onError={(e) => {
        const fallback = base + "avatars/" + DEFAULT_AVATAR + ".svg";
        if (!e.currentTarget.src.endsWith(fallback))
          e.currentTarget.src = fallback;
      }}
      width="36"
      height="36"
    />
  );
}
