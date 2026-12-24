import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import type { ProfileTarget } from "../../shared/player-profile";
import { Avatar } from "./Avatar";
import { PlayerPage } from "./PlayerPage";

/** The dialog must never conceal a newly arrived discard or call decision. */
export const ProfileClock = createContext<{
  action?: string;
  seconds: number;
  ended: boolean;
  focusHand: () => void;
} | null>(null);

function ProfileDialog({
  target,
  path,
  name,
  close,
}: {
  path: string;
  target: ProfileTarget;
  name: string;
  close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const clock = useContext(ProfileClock);
  const openedOn = useRef(clock?.action);
  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  useLayoutEffect(() => {
    if (!clock || (!clock.ended && clock.action === openedOn.current)) return;
    // Returning focus to the avatar would leave keyboard shortcuts disabled.
    dialog.current?.close();
    if (clock.action && !clock.ended) clock.focusHand();
    close();
  }, [clock, close]);
  return createPortal(
    <dialog
      ref={dialog}
      className="player-page"
      role="dialog"
      aria-label={name + "的玩家主页"}
      onKeyDown={(event) => event.stopPropagation()}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) close();
      }}
    >
      <div className="player-bar">
        <span>玩家主页</span>
        {clock && (
          <span className={clock.action ? "player-turn" : ""}>
            {clock.action
              ? "轮到你了 · " + clock.seconds + " 秒"
              : "对局计时中"}
          </span>
        )}
        <button type="button" aria-label="关闭玩家主页" onClick={close}>
          {clock ? "回到牌桌" : null}
          <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
            <path
              d="m5 5 10 10M15 5 5 15"
              stroke="currentColor"
              strokeWidth="1.7"
              strokeLinecap="round"
            />
          </svg>
        </button>
      </div>
      <PlayerPage path={path} target={target} close={close} />
    </dialog>,
    document.body,
  );
}

export function ProfileAvatar({
  player,
  target,
}: {
  player: { avatarId?: string; displayName: string };
  target: ProfileTarget;
}) {
  const label = "查看" + player.displayName + "的主页";
  const path =
    "/players/profile?" +
    new URLSearchParams(Object.entries(target).map(([k, v]) => [k, String(v)]));
  // A different seat or identity must not inherit an open dialog.
  return (
    <AvatarTrigger
      target={target}
      key={path}
      player={player}
      path={path}
      label={label}
    />
  );
}

function AvatarTrigger({
  target,
  player,
  path,
  label,
}: {
  player: { avatarId?: string; displayName: string };
  path: string;
  target: ProfileTarget;
  label: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className="profile-trigger"
        aria-label={label}
        title={label}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        <Avatar id={player.avatarId} label="" />
      </button>
      {open && (
        <ProfileDialog
          target={target}
          path={path}
          name={player.displayName}
          close={() => setOpen(false)}
        />
      )}
    </>
  );
}
