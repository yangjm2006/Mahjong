import { useContext, useEffect, useRef, useState } from "react";
import {
  LEADERBOARD_PAGE_SIZE,
  LEADERBOARD_SCOPES,
  type LeaderboardPage,
  type LeaderboardScope,
} from "../../shared/leaderboard";
import { tierName } from "../../shared/rating";
import { api } from "./api";
import { HonorScene } from "./honor-marks";
import { ProfileSocial } from "./PlayerPage";
import { ProfileAvatar } from "./ProfileAvatar";
import { TitleBadge } from "./TitleBadge";
import "./leaderboard.css";

function Place({ rank }: { rank: number }) {
  return (
    <span className="board-place" data-rank={rank}>
      {rank <= 3 && (
        <svg viewBox="0 0 40 46" aria-hidden="true">
          <path fill="currentColor" d="M10 25h20l2 20-12-6-12 6z" />
          <path
            fill="#fff"
            opacity=".5"
            d="M13 29h2l-1 11-2 1zm14 0h-2l1 11 2 1z"
          />
          <path
            fill="currentColor"
            d="M20 0l6 3 7 2 3 7 3 6-3 7-3 6-7 2-6 3-6-3-7-2-3-6-3-7 3-6 3-7 7-2z"
          />
          <circle cx="20" cy="18" r="15" fill="var(--medal)" stroke="white" />
          <path
            stroke="currentColor"
            fill="none"
            d="M9 15q-1 9 7 13m15-13q1 9-7 13"
          />
          <path d="M20 4l2 2-2 2-2-2zm0 23 2 2-2 2-2-2z" fill="currentColor" />
        </svg>
      )}
      <b>{rank}</b>
    </span>
  );
}

function Standings({ data }: { data: LeaderboardPage }) {
  return (
    <table
      className="board-table"
      aria-label={data.scope === "friends" ? "好友排行榜" : "全服排行榜"}
    >
      <thead>
        <tr>
          <th scope="col">名次</th>
          <th scope="col">玩家</th>
          <th scope="col" className="board-games">
            计分场次
          </th>
          <th scope="col" className="board-tier">
            尾数
          </th>
          <th scope="col" aria-sort="descending">
            等级分 <span aria-hidden="true">↓</span>
          </th>
        </tr>
      </thead>
      <tbody>
        {data.items.map((player) => (
          <tr
            key={player.rankKey}
            className={player.mine ? "board-me" : undefined}
          >
            <td>
              <Place rank={player.rank} />
            </td>
            <td>
              <div className="board-player">
                <ProfileAvatar
                  target={{ rankKey: player.rankKey }}
                  player={player}
                />
                <div>
                  <strong title={player.displayName}>
                    {player.displayName}
                  </strong>
                  <TitleBadge id={player.titleId} />
                </div>
                {player.mine && <small>我</small>}
              </div>
            </td>
            <td className="board-games">{player.matches.toLocaleString()}</td>
            <td className="board-tier">{tierName(player.rating)}</td>
            <td className="board-score">
              <strong>{player.rating}</strong>
              <small>{tierName(player.rating)}</small>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Pager({
  page,
  pages,
  go,
}: {
  page: number;
  pages: number;
  go: (page: number) => void;
}) {
  return (
    <nav className="board-pager" aria-label="排行榜翻页">
      <button
        className="secondary"
        disabled={page <= 1}
        onClick={() => go(page - 1)}
      >
        上一页
      </button>
      {pages <= 5 ? (
        <span>
          第 {page} / {pages} 页
        </span>
      ) : (
        <form
          key={page}
          onSubmit={(event) => {
            event.preventDefault();
            go(Number(new FormData(event.currentTarget).get("page")));
          }}
        >
          <input
            type="number"
            inputMode="numeric"
            aria-label="页码"
            name="page"
            required
            min={1}
            max={pages}
            defaultValue={page}
          />
          <span>/ {pages}</span>
          <button className="text-button" type="submit">
            跳转
          </button>
        </form>
      )}
      <button
        className="secondary"
        disabled={page >= pages}
        onClick={() => go(page + 1)}
      >
        下一页
      </button>
    </nav>
  );
}

interface Props {
  guest: boolean;
  friendsEnabled: boolean;
  onLogin: () => void;
  onFriends: () => void;
}

export default function Leaderboard({
  guest,
  friendsEnabled,
  onLogin,
  onFriends,
}: Props) {
  const social = useContext(ProfileSocial);
  const [scope, setScope] = useState<LeaderboardScope>("global");
  const [pages, setPages] = useState({ global: 1, friends: 1 });
  const [revision, refresh] = useState(0);
  const [result, setResult] = useState<LeaderboardPage>();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const list = useRef<HTMLElement>(null);
  const focus = useRef<"me" | "list" | null>(null);
  const page = pages[scope];
  const friends = scope === "friends";
  const needsLogin = guest && friends;
  const canRead = !friends || (!guest && friendsEnabled);
  // Presence changes and new messages do not change the ranking.
  const members = friends
    ? social?.snapshot?.friends
        .map((f) => f.uid)
        .sort()
        .join(",")
    : undefined;
  const data = result?.scope === scope && result.page === page ? result : null;
  const me = data?.me;
  const pageCount = data ? Math.ceil(data.visible / LEADERBOARD_PAGE_SIZE) : 0;

  useEffect(() => {
    if (!canRead) return;
    const controller = new AbortController();
    const { signal } = controller;
    setLoading(true);
    setError("");
    api<LeaderboardPage>(
      `/leaderboard?scope=${scope}&page=${page}`,
      "GET",
      undefined,
      {},
      { signal },
    )
      .then((response) => {
        if (signal.aborted) return;
        setResult(response);
        if (response.page !== page)
          setPages((p) => ({ ...p, [scope]: response.page }));
      })
      .catch((e) => {
        if (!signal.aborted) {
          setResult(undefined);
          setError(e.message);
          focus.current = null;
        }
      })
      .finally(() => {
        if (!signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [scope, page, revision, canRead, members]);

  function focusRow() {
    const avatar = list.current?.querySelector<HTMLButtonElement>(
      ".board-me .profile-trigger",
    );
    avatar?.focus({ preventScroll: true });
    avatar?.scrollIntoView({ block: "center" });
  }
  useEffect(() => {
    if (!data || !focus.current) return;
    if (focus.current === "me") focusRow();
    else {
      list.current?.focus({ preventScroll: true });
      list.current?.scrollIntoView({ block: "start" });
    }
    focus.current = null;
  }, [data]);

  function go(next: number, target: "me" | "list" = "list") {
    if (next === page && target === "me") return focusRow();
    focus.current = target;
    setPages((p) => ({ ...p, [scope]: next }));
  }

  return (
    <main className="container leaderboard">
      <header className="honor-hero board-banner">
        <HonorScene />
        <h1>排行榜</h1>
        <div className="board-summary">
          {me ? (
            <>
              <span>
                我的排名 <b>第 {me.rank} 名</b>
              </span>
              <span>
                等级分 <b>{me.rating}</b>
              </span>
            </>
          ) : guest ? (
            "注册或登录账号后即可参与排名。"
          ) : (
            "按等级分从高到低排名，同分并列。"
          )}
        </div>
        {me && (
          <button type="button" onClick={() => go(me.page, "me")}>
            <svg
              viewBox="0 0 20 20"
              width="16"
              height="16"
              stroke="currentColor"
              fill="none"
              strokeWidth="1.6"
              aria-hidden="true"
            >
              <circle cx="10" cy="10" r="6.5" />
              <circle cx="10" cy="10" r="2" fill="currentColor" />
              <path d="M10 0v5m0 10v5M0 10h5m10 0h5" />
            </svg>
            定位到我
          </button>
        )}
      </header>
      <section
        className="board-list"
        ref={list}
        tabIndex={-1}
        aria-label="等级分排名"
      >
        <div className="board-tools">
          <nav aria-label="排行榜范围">
            {LEADERBOARD_SCOPES.map((kind) => (
              <button
                type="button"
                key={kind}
                aria-pressed={scope === kind}
                onClick={() => {
                  if (scope === kind) return;
                  focus.current = null;
                  setError("");
                  setLoading(true);
                  setScope(kind);
                }}
              >
                {kind === "global" ? "全服榜" : "好友榜"}
              </button>
            ))}
          </nav>
          {canRead && (
            <div>
              <span role="status">{data && `共 ${data.total} 人`}</span>
              <button
                type="button"
                title="刷新排行榜"
                aria-label="刷新排行榜"
                disabled={loading}
                onClick={() => refresh((n) => n + 1)}
              >
                <svg
                  width="19"
                  height="19"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M20 11A8 8 0 1 0 18 18M20 5v6h-6" />
                </svg>
              </button>
            </div>
          )}
        </div>
        {friends && !friendsEnabled ? (
          <p className="board-notice">好友功能暂未开放。</p>
        ) : needsLogin ? (
          <div className="board-notice">
            登录后就能和好友比一比。
            <button className="secondary" onClick={onLogin}>
              登录账号
            </button>
          </div>
        ) : error ? (
          <div role="alert" className="board-notice">
            {error}
            <button className="secondary" onClick={() => refresh((n) => n + 1)}>
              重新加载
            </button>
          </div>
        ) : !data ? (
          <p role="status" className="board-notice">
            正在加载排行榜…
          </p>
        ) : !data.total ? (
          <p className="board-notice">暂时还没有玩家上榜。</p>
        ) : (
          <>
            <Standings data={data} />
            {friends && data.total === 1 && (
              <div className="board-notice">
                好友榜上暂时只有你。
                <button type="button" className="secondary" onClick={onFriends}>
                  添加好友
                </button>
              </div>
            )}
            {pageCount > 1 && <Pager page={page} pages={pageCount} go={go} />}
            <p className="board-hint">
              {friends ? "好友榜包括你和你的好友" : "全服正式账号参与排名"}
              ，同分并列。点击头像查看玩家主页。
              {data.visible < data.total && "屏蔽期间，双方在榜单上互不可见。"}
            </p>
          </>
        )}
      </section>
    </main>
  );
}
