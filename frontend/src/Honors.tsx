import { useEffect, useState } from "react";
import {
  HONORS,
  honorById,
  type HonorBook,
  type HonorId,
} from "../../shared/honors";
import type { CurrentUser } from "../../shared/types";
import { api } from "./api";
import { HonorMark, HonorScene } from "./honor-marks";
import { TitleBadge, TitledName } from "./TitleBadge";

function useHonors() {
  const [book, setBook] = useState<HonorBook>();
  const [error, setError] = useState("");
  const [version, reload] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setError("");
    api<HonorBook>("/me/honors", "GET", undefined, {}, { signal })
      .then((data) => {
        if (!signal.aborted) setBook(data);
      })
      .catch((e) => {
        if (!signal.aborted) setError(e.message);
      });
    return () => controller.abort();
  }, [version]);
  return {
    book,
    placeholder: error ? (
      <p className="account-error" role="alert">
        {error}{" "}
        <button className="text-button" onClick={() => reload((v) => v + 1)}>
          重新加载成就
        </button>
      </p>
    ) : (
      <p role="status" className="page-sub">
        正在整理成就…
      </p>
    ),
  };
}

export function MatchAwards({
  matchId,
  onOpen,
}: {
  matchId: string;
  onOpen: () => void;
}) {
  const { book } = useHonors();
  const unlocked = HONORS.filter(
    (h) => book?.earned[h.id]?.matchId === matchId,
  );
  if (!unlocked.length) return null;
  return (
    <button type="button" className="match-awards" onClick={onOpen}>
      <HonorMark honor={unlocked[0]} />
      <span>
        <b>本场新获 {unlocked.length} 项成就</b>
        <span className="award-titles">
          {unlocked.slice(0, 2).map((h) => (
            <TitleBadge key={h.id} id={h.id} />
          ))}
          {unlocked.length > 2 && <small>+{unlocked.length - 2}</small>}
        </span>
      </span>
      <span>去佩戴 ›</span>
    </button>
  );
}

const groups = [...new Set(HONORS.map((h) => h.group))];
const filters = ["本场新获", "全部", "已获得", "未获得"] as const;
const date = new Intl.DateTimeFormat("zh-CN", {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

export function Honors({
  me,
  matchId,
  onOpen,
  onWear,
}: {
  me: CurrentUser;
  matchId?: string;
  onOpen?: () => void;
  onWear: (id?: HonorId) => void;
}) {
  const { book, placeholder } = useHonors();
  const [filter, setFilter] = useState<(typeof filters)[number]>(
    matchId ? "本场新获" : "全部",
  );
  const [pending, setPending] = useState<HonorId>();
  const [error, setError] = useState<{ id: HonorId; message: string }>();
  const [notice, setNotice] = useState("");
  const worn = honorById(me.titleId);
  if (!book) return placeholder;
  const earned = HONORS.filter((h) => book.earned[h.id]).sort(
    (a, b) => book.earned[b.id]!.at - book.earned[a.id]!.at,
  );
  if (onOpen) {
    const featured = worn ?? earned[0];
    return (
      <button type="button" className="honor-preview" onClick={onOpen}>
        <HonorMark honor={featured ?? honorById("east")!} />
        <span>
          <b>
            我的成就 · {earned.length} / {HONORS.length}
          </b>
          {earned.length ? (
            <span>
              {earned.slice(0, 3).map((h) => (
                <TitleBadge key={h.id} id={h.id} />
              ))}
            </span>
          ) : (
            <small>完成首场对局，解锁「东风客」</small>
          )}
        </span>
        <span>查看全部 ›</span>
      </button>
    );
  }

  async function wear(id: HonorId) {
    if (pending) return;
    setPending(id);
    setError(undefined);
    setNotice("");
    try {
      const result = await api<{ id: HonorId | null }>("/me/title", "PUT", {
        id: me.titleId === id ? null : id,
      });
      onWear(result.id ?? undefined);
      setNotice(
        result.id
          ? "已佩戴「" + honorById(result.id)!.title + "」"
          : "已摘下称号",
      );
    } catch (e) {
      setError({ id, message: (e as Error).message });
    } finally {
      setPending(undefined);
    }
  }

  const visible = HONORS.filter((h) =>
    filter === "本场新获"
      ? book.earned[h.id]?.matchId === matchId
      : filter === "全部" || !!book.earned[h.id] === (filter === "已获得"),
  );
  return (
    <section className="honors" aria-label="成就与称号">
      <div className="honor-hero">
        <HonorScene />
        <div>
          <h2>成就与称号</h2>
          <p>
            <TitledName player={me} />
            {!worn && <span>尚未佩戴称号</span>}
          </p>
          <div className="honor-total">
            <progress
              aria-label="成就收集进度"
              value={earned.length}
              max={HONORS.length}
            />
            <span>
              已获得 <b>{earned.length}</b> / {HONORS.length}
            </span>
          </div>
        </div>
      </div>
      <p className="honor-intro">
        完赛后自动解锁，托管也计入。可佩戴一个称号，展示在昵称旁。
      </p>
      <div className="honor-filter" role="group" aria-label="筛选成就">
        {filters
          .filter((key) => key !== "本场新获" || matchId)
          .map((key) => (
            <button
              key={key}
              type="button"
              aria-pressed={filter === key}
              onClick={() => setFilter(key)}
            >
              {key}
            </button>
          ))}
      </div>
      <span className="visually-hidden" role="status">
        {notice}
      </span>
      {!visible.length && (
        <p className="honor-intro">
          {earned.length
            ? "全部成就都已获得。"
            : "还没有获得成就，先完成一场对局吧。"}
        </p>
      )}
      {groups.map((group) => {
        const items = visible.filter((h) => h.group === group);
        if (!items.length) return null;
        const total = HONORS.filter((h) => h.group === group).length;
        return (
          <section className="honor-group" key={group} data-group={group}>
            <h3>
              {group}
              <span>
                {earned.filter((h) => h.group === group).length} / {total}
              </span>
            </h3>
            <div className="honor-grid">
              {items.map((h) => {
                const record = book.earned[h.id];
                const active = me.titleId === h.id;
                const value = Math.min(book.progress[h.metric] ?? 0, h.goal);
                return (
                  <article
                    key={h.id}
                    className={
                      active ? "wearing" : record ? "earned" : "locked"
                    }
                  >
                    <HonorMark honor={h} />
                    <div className="honor-body">
                      <div className="honor-name">
                        <b>{h.name}</b>
                        <TitleBadge id={h.id} />
                      </div>
                      <p>{h.hint}</p>
                      {record ? (
                        <div className="honor-achieved">
                          <time dateTime={new Date(record.at).toISOString()}>
                            {date.format(record.at)} 获得
                          </time>
                          <button
                            type="button"
                            disabled={!!pending}
                            aria-label={(active ? "摘下" : "佩戴") + h.title}
                            onClick={() => wear(h.id)}
                          >
                            {pending === h.id
                              ? "保存中…"
                              : active
                                ? "已佩戴 · 摘下"
                                : "佩戴"}
                          </button>
                        </div>
                      ) : (
                        <div className="honor-progress">
                          <progress
                            aria-label={h.name + "进度"}
                            value={value}
                            max={h.goal}
                          />
                          <span>
                            {value.toLocaleString()} / {h.goal.toLocaleString()}
                          </span>
                        </div>
                      )}
                      {error?.id === h.id && (
                        <p className="account-error" role="alert">
                          {error.message}
                        </p>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          </section>
        );
      })}
    </section>
  );
}
