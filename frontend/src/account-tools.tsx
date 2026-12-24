import { TitledName } from "./TitleBadge";
import type { CurrentUser } from "../../shared/types";
import { useEffect, useRef, useState } from "react";
import { api, createMutationClient } from "./api";
import { Avatar } from "./Avatar";
import { AvatarUpload } from "./avatar-upload";
import { shareText } from "./share";
import { DEFAULT_AVATAR, UPLOADED_AVATAR_PATTERN } from "../../shared/avatars";
import {
  nicknameInfo,
  NICKNAME_INPUT_LIMIT,
  NICKNAME_LIMIT,
} from "../../shared/nickname";
import type { SocialProfile, SocialCapabilities } from "../../shared/social";
const DAY = 86_400_000;
export function AccountTools({
  me,
  children,
  capabilities,
  onUpdated,
}: {
  me: CurrentUser;
  children: React.ReactNode;
  capabilities: Partial<SocialCapabilities>;
  onUpdated: () => Promise<void>;
}) {
  const [profile, setProfile] = useState<SocialProfile | null>(null),
    [name, setName] = useState(""),
    [avatar, setAvatar] = useState<string>(DEFAULT_AVATAR),
    [editing, setEditing] = useState(false),
    [uploading, setUploading] = useState(false),
    [revoking, setRevoking] = useState(false),
    [password, setPassword] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [message, setMessage] = useState(""),
    [clockSkew, setClockSkew] = useState(0);
  const flowId = useRef(crypto.randomUUID());
  const live = useRef(true);
  const loading = useRef<AbortController | null>(null);
  const [call] = useState(createMutationClient);
  useEffect(() => {
    live.current = true;
    void load();
    return () => {
      live.current = false;
      loading.current?.abort();
    };
  }, [me.userId]);
  /** `reset` drops unsaved edits; an avatar upload keeps a half-typed name. */
  async function load(reset = true) {
    loading.current?.abort();
    const controller = new AbortController();
    loading.current = controller;
    const { signal } = controller;
    try {
      const p = await api<SocialProfile>(
        "/profile",
        "GET",
        undefined,
        {},
        { signal },
      );
      if (!live.current || signal.aborted) return;
      setProfile(p);
      setClockSkew(Date.now() - p.serverTime);
      if (reset) {
        setName(p.displayName);
        setAvatar(p.avatarId);
      }
    } catch (e) {
      if (live.current && !signal.aborted) setError((e as Error).message);
    } finally {
      if (loading.current === controller) loading.current = null;
    }
  }
  function openEditor() {
    if (!profile) return;
    setName(profile.displayName);
    setAvatar(profile.avatarId);
    setError("");
    setMessage("");
    setUploading(false);
    setEditing(true);
    // Editing starts from the displayed version. A background reload here
    // could overwrite the first keystrokes. Save checks profileVersion.
  }
  const nickname = nicknameInfo(name);
  const renameUntil =
      profile?.lastNicknameChangedAt == null
        ? 0
        : profile.lastNicknameChangedAt + DAY + clockSkew,
    renameLocked = renameUntil > Date.now(),
    renameAt = new Date(renameUntil).toLocaleString("zh-CN", {
      month: "numeric",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }),
    changed =
      !!profile &&
      !nickname.error &&
      (nickname.value !== profile.displayName || avatar !== profile.avatarId);
  async function run(fn: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await fn();
    } catch (e) {
      if (live.current) {
        setError((e as Error).message);
        if ((e as any).code === "PROFILE_VERSION_CONFLICT") await load();
      }
    } finally {
      if (live.current) setBusy(false);
    }
  }
  return (
    <section className="account-tools">
      {error && (
        <p className="account-error" role="alert">
          {error}
        </p>
      )}
      {message && <p role="status">{message}</p>}
      <div className="profile-head">
        <Avatar
          id={editing ? avatar : (profile?.avatarId ?? me.avatarId)}
          label={editing ? "头像预览" : "我的头像"}
        />
        <div>
          <h2>
            <TitledName
              player={{
                displayName: profile?.displayName ?? me.displayName,
                titleId: me.titleId,
              }}
            />
          </h2>
          {profile && (
            <p>
              UID <code>{profile.uid}</code>{" "}
              <button
                className="text-button"
                onClick={() =>
                  run(async () => {
                    const result = await shareText(String(profile.uid));
                    setMessage(
                      result === "copied"
                        ? "UID 已复制，发给朋友就能加你"
                        : "请选中下方的 UID 手动复制",
                    );
                  })
                }
              >
                复制
              </button>
            </p>
          )}
        </div>
      </div>
      {children}
      {profile && (
        <>
          <div className="social-actions">
            {capabilities.profileEditing && !editing && (
              <button className="secondary" onClick={openEditor}>
                编辑资料
              </button>
            )}
            {capabilities.sessionManagement && (
              <button
                className="secondary"
                onClick={() => {
                  setRevoking((v) => !v);
                  setPassword("");
                }}
              >
                退出其他设备
              </button>
            )}
          </div>
          {editing && uploading && (
            <AvatarUpload
              version={profile.profileVersion}
              onRefresh={() => load(false)}
              onCancel={() => setUploading(false)}
              onSaved={async (id) => {
                await load(false);
                if (!live.current) return;
                setAvatar(id);
                await onUpdated();
                setUploading(false);
                setMessage("新头像挂上了");
              }}
            />
          )}
          {editing && !uploading && (
            <form
              className="profile-editor"
              onSubmit={(e) => {
                e.preventDefault();
                if (!changed) return;
                void run(async () => {
                  await call(
                    "/profile",
                    {
                      displayName: nickname.value,
                      avatarId: avatar,
                      expectedProfileVersion: profile.profileVersion,
                    },
                    "PATCH",
                  );
                  if (!live.current) return;
                  await load();
                  await onUpdated();
                  setEditing(false);
                  setMessage("已保存。过去的牌谱里仍是当时的样子。");
                });
              }}
            >
              <label>
                名字
                <input
                  value={name}
                  maxLength={NICKNAME_INPUT_LIMIT}
                  aria-invalid={!!nickname.error}
                  disabled={renameLocked || busy}
                  onChange={(e) => setName(e.target.value)}
                  autoComplete="nickname"
                />
              </label>
              <p className={nickname.error ? "account-error" : "muted"}>
                {nickname.error ||
                  (renameLocked
                    ? `名字每 24 小时可改一次，${renameAt} 之后可以再改。`
                    : `${nickname.length}/${NICKNAME_LIMIT} 字。名字每 24 小时可改一次。`)}
              </p>
              <div
                className="avatar-picker"
                role="group"
                aria-label="选一个头像"
              >
                <div className="avatar-tools">
                  <span>头像</span>
                  {UPLOADED_AVATAR_PATTERN.test(profile.avatarId) && (
                    <button
                      type="button"
                      className="avatar-photo"
                      disabled={busy}
                      aria-pressed={avatar === profile.avatarId}
                      onClick={() => setAvatar(profile.avatarId)}
                    >
                      <Avatar id={profile.avatarId} label="" />
                      我的照片
                    </button>
                  )}
                  <button
                    type="button"
                    className="text-button"
                    disabled={busy}
                    onClick={() => {
                      setMessage("");
                      setUploading(true);
                    }}
                  >
                    上传照片
                  </button>
                </div>
                <div className="avatar-grid">
                  {profile.avatars.map((a) => (
                    <button
                      type="button"
                      key={a.id}
                      disabled={busy}
                      aria-pressed={avatar === a.id}
                      onClick={() => setAvatar(a.id)}
                    >
                      <Avatar id={a.id} label="" />
                      <span>{a.name}</span>
                    </button>
                  ))}
                </div>
              </div>
              <p className="muted">在牌桌里时，资料要等离开后才能改。</p>
              <div className="actions">
                <button className="primary" disabled={busy || !changed}>
                  {busy ? "正在保存…" : "保存"}
                </button>
                <button
                  type="button"
                  className="text-button"
                  disabled={busy}
                  onClick={() => {
                    setEditing(false);
                    setName(profile.displayName);
                    setAvatar(profile.avatarId);
                  }}
                >
                  取消
                </button>
              </div>
            </form>
          )}
        </>
      )}
      {revoking && (
        <form
          className="devices"
          onSubmit={(e) => {
            e.preventDefault();
            void run(async () => {
              try {
                await call("/auth/sessions/revoke-others", {
                  currentPassword: password,
                  flowId: flowId.current,
                });
                if (live.current) {
                  setRevoking(false);
                  setMessage("其他设备都已退出，这台照常");
                }
              } finally {
                setPassword("");
              }
            });
          }}
        >
          <p>
            除了这台，其他设备上的登录都会失效；那边若正在打牌，会交给假想妖托管。
          </p>
          <label>
            当前密码
            <input
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </label>
          <button className="primary" disabled={busy || !password}>
            全部退出
          </button>
          <button
            type="button"
            className="text-button"
            onClick={() => {
              setRevoking(false);
              setPassword("");
            }}
          >
            取消
          </button>
        </form>
      )}
    </section>
  );
}
