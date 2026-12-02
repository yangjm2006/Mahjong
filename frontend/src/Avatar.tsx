import React from "react";
import {
  AVATARS,
  DEFAULT_AVATAR,
  UPLOADED_AVATAR_PATTERN,
} from "../../shared/avatars";
export function Avatar({ id, label }: { id?: string; label?: string }) {
  const uploaded = !!id && UPLOADED_AVATAR_PATTERN.test(id);
  const avatar =
    AVATARS.find((a) => a.id === id) ??
    AVATARS.find((a) => a.id === DEFAULT_AVATAR)!;
  return (
    <img
      className="profile-avatar"
      src={
        (import.meta.env?.BASE_URL ?? "/") +
        (uploaded
          ? "api/v2/avatars/" + id
          : "avatars/" + avatar.id + ".svg")
      }
      alt={
        label ??
        (uploaded
          ? "自定义头像"
          : avatar.name + "头像")
      }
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
