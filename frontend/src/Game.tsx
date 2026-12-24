import { ProfileClock } from "./ProfileAvatar";
import { MatchAwards } from "./Honors";
import React, {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
} from "react";
import {
  tileName,
  AUTOPILOT_BOT_LEVEL,
  botLevelLabel,
  type MatchView,
  type Frame,
} from "../../shared/types";
import { Standings } from "./Standings";
import { windName as wind } from "./PlayerPlate";
import { RatingSummary } from "./rating-view";
import { Tile } from "./Tile";
import { HandResult } from "./HandResult";
import { TableView, useTableMode } from "./TableView";
import { useFullscreen } from "./use-fullscreen";
import { SoundToggles } from "./sound-toggles";
import { createAnchorStore, handTop } from "./hand-anchors";
import { frameEvents } from "./match-events";
import { useReducedMotion } from "./motion";
import { CallStamps, type PlayStep } from "./CallStamps";
import { playEvents, playSound } from "./sounds";
import { duckMusic, setMusicMood, startMusic, stopMusic } from "./music";
import { musicMood } from "./music-mood";
import { DISCARD_LANDS_AFTER, RESULT_HOLD } from "./table3d/timing";
import { CallChoices, ResponseSource, WaitPreview } from "./turn-feedback";
import { discardPreview, responseTarget } from "../../shared/game-feedback";
import { actionNames, formatName, resultNames } from "./match-labels";
import { useTableActions } from "./use-table-actions";
import type { TableContext } from "./table-actions";
const endNames: Record<string, string> = {
  BANKRUPTCY: "有人被击飞",
  DEALER_AGARI_YAME: "庄家和牌后收场",
  DEALER_TENPAI_YAME: "庄家听牌后收场",
  SCHEDULE_COMPLETE: "赛程走完",
  EXTENSION_TARGET_REACHED: "延长战有人达到 30,000 点",
  EXTENSION_HARD_LIMIT: "延长战走完",
};
export function Game({
  chat,
  view: v,
  frame,
  network,
  binding,
  userId,
  identity,
  authorized,
  emit,
  setError,
  resultError,
  resultBusy,
  onHome,
  onNew,
  onRematch,
  onReplay,
  onHonors,
  sound = false,
  music = false,
  onToggleSound,
  onToggleMusic,
}: {
  chat?: React.ReactNode;
  view: MatchView;
  userId: string;
  identity: string;
  authorized: (context: TableContext) => boolean;
  frame: Frame;
  network: boolean;
  binding: string;
  emit: (e: string, p: any, id?: string) => Promise<any>;
  setError: (s: string) => void;
  resultError?: string;
  resultBusy?: boolean;
  onNew: () => void;
  onHome: () => void;
  onRematch?: () => void;
  onReplay: () => void;
  onHonors?: () => void;
  /** Table sounds are on (the player's setting; off by default). */
  sound?: boolean;
  /** Table music is on (the player's setting; off by default). */
  music?: boolean;
  /** Flip those settings; the switches show on the top line in fullscreen, where the site header is hidden. */
  onToggleSound?: () => void;
  onToggleMusic?: () => void;
}) {
  const controls = useTableActions({
    frame,
    network,
    binding,
    userId,
    identity,
    authorized,
    emit,
    setError,
  });
  const a = controls.actions;
  const [switchingControl, setSwitchingControl] = useState(false);
  const table = useTableMode(userId);
  const fullscreen = useFullscreen();
  // Each step of play, read from what changed since the last view: it drives
  // the stamps and the sounds.
  const heard = useRef(frame);
  const mood = musicMood(v);
  useEffect(() => setMusicMood(mood), [mood]);
  useEffect(() => {
    if (!music) return;
    startMusic();
    return stopMusic;
  }, [music]);
  const reduce = useReducedMotion();
  const [step, setStep] = useState<PlayStep | null>(null);
  // While a hand's end plays out, its result panel waits (handId held).
  const [held, setHeld] = useState<string | null>(null);
  const holdTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(holdTimer.current), []);
  useEffect(() => {
    const before = heard.current;
    heard.current = frame;
    if (before === frame) return;
    const events = frameEvents(before, frame);
    // A new hand gives no events (its deal is just shown), but it is heard.
    if (
      sound &&
      events?.length === 0 &&
      before.state.hand.handId !== frame.state.hand.handId
    )
      playSound("deal");
    if (!events?.length) return;
    setStep((s) => ({ id: (s?.id ?? 0) + 1, events }));
    const left = (v.hand.resultDisplayUntil ?? 0) - frame.serverTime;
    if (
      events.some((e) => e.type === "win" || e.type === "draw") &&
      left > RESULT_HOLD.minRemaining * 1000
    ) {
      const id = v.hand.handId;
      setHeld(id);
      clearTimeout(holdTimer.current);
      holdTimer.current = setTimeout(
        () => setHeld((h) => (h === id ? null : h)),
        (table.active === "3d" ? RESULT_HOLD.table3d : RESULT_HOLD.flat) * 1000,
      );
    }
    if (!sound) return;
    if (events.some((e) => ["riichi", "win", "draw"].includes(e.type)))
      duckMusic();
    // On the moving 3D table a discard sounds as the tile lands.
    const flying = table.active === "3d" && !reduce;
    const land = events.some((e) => e.type === "discard")
      ? DISCARD_LANDS_AFTER
      : 0;
    playEvents(events, flying ? land : 0);
  }, [frame]);
  const { selected, riichi, modal, pending } = a;
  const can = a.can,
    d = v.self.decision,
    options = d?.options ?? [];
  const deadline = d?.deadlineAt ?? v.hand.resultDisplayUntil;
  const [seconds, setSeconds] = useState(0);
  useLayoutEffect(() => {
    if (deadline === null) return;
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      const remaining = deadline - a.serverNow();
      const secondsLeft = Math.max(0, Math.ceil(remaining / 1000));
      setSeconds(secondsLeft);
      if (secondsLeft > 0) {
        // Wake at the next displayed second, including the exact action deadline.
        const delay = remaining - (secondsLeft - 1) * 1000;
        timer = setTimeout(tick, Math.ceil(delay));
      }
    };
    tick();
    return () => clearTimeout(timer);
  }, [a, deadline, frame]);
  const time = d ? seconds : null;
  const selectedOption = a.selectedOption;
  const preview = can ? discardPreview(v, selectedOption) : null;
  const hand = v.hand,
    self = v.viewerSeat,
    finished = hand.phase === "MATCH_RESULT";
  const own = hand.seats[self];
  const tiles = v.self.concealedTiles;
  // 3D own hand: the scene draws it and publishes where each tile sits; the
  // same hand buttons are then laid transparently over those tiles.
  const [anchorStore] = useState(createAnchorStore);
  const anchors = useSyncExternalStore(anchorStore.subscribe, anchorStore.get);
  const overlay = table.active === "3d" && anchors.size > 0;
  const playable = new Set(
    options
      .filter((o) => o.type === (riichi ? "RIICHI_DISCARD" : "DISCARD"))
      .map((o) => o.tile),
  );
  const ownTiles =
    v.self.drawnTile === null ? tiles : [...tiles, v.self.drawnTile];
  const hand3d = {
    selected,
    dim: can ? ownTiles.filter((t) => !playable.has(t)).join(",") : "",
    anchors: anchorStore,
  };
  const place = (t: number): CSSProperties | undefined => {
    const r = overlay ? anchors.get(t) : undefined;
    return r && { left: r.x, top: r.y, width: r.width, height: r.height };
  };
  const stageTop = overlay ? handTop(anchors) : null;
  const unique = [
    ...new Set(
      options
        .filter((o) => !["DISCARD", "RIICHI_DISCARD"].includes(o.type))
        .map((o) => o.type),
    ),
  ];
  const target = responseTarget(v);
  const meldChoice = modal?.options[0]?.type;
  const showMeldChoices =
    target &&
    modal &&
    meldChoice &&
    ["CHI", "PON", "DAIMINKAN"].includes(meldChoice) &&
    modal.options.every((o) => o.type === meldChoice);
  const availableResponses = [
    ...new Set(
      options
        .filter((o) => ["CHI", "PON", "DAIMINKAN", "RON"].includes(o.type))
        .map((o) => actionNames[o.type]),
    ),
  ];
  const actionPrompt =
    v.status === "ABORTED"
      ? "本场意外中止"
      : pending || d?.submittedRequestId
        ? "已出手，静候结果"
        : !network && v.status === "RUNNING"
          ? "正在同步牌桌，操作已暂停"
          : d?.owner === "AI"
            ? "假想妖替你想着…"
            : d?.disabledReason === "CONTROL_PENDING"
              ? "下一手起由你接手"
              : can
                ? hand.phase === "SELF_ACTION"
                  ? selected !== null && selectedOption
                    ? `已选 ${tileName(selected)}`
                    : riichi
                      ? "选一张牌，立直打出"
                      : a.quick
                        ? "轮到你，点一张牌即打出"
                        : "轮到你，选一张牌打出"
                  : `你可以${availableResponses.join("、")}，或者过`
                : hand.phase === "HAND_RESULT"
                  ? "这一局，落定"
                  : hand.phase === "SELF_ACTION" && hand.activeSeat !== null
                    ? `${v.players[hand.activeSeat].displayName}${v.players[hand.activeSeat].effectiveControl === "AI" ? "（假想妖）" : ""}思考中…`
                    : "等他家拿主意…";
  const profileClock = {
    action: d?.canSubmit ? d.decisionId : undefined,
    focusHand: () => controls.region.current?.focus({ preventScroll: true }),
    seconds,
    ended: v.status !== "RUNNING" || hand.phase === "HAND_RESULT" || !!modal,
  };
  return (
    <main className="play-page">
      <div className="game-topline" inert={!!modal}>
        <span className="topline-status">
          <span
            className={`status-dot ${network ? "on" : ""}`}
            aria-hidden="true"
          />
          {network ? "已连接" : "重连中，计时继续"}
          <span className="topline-format">{formatName(v.format)}</span>
        </span>
        {!modal && !finished && hand.phase !== "HAND_RESULT" && (
          <ProfileClock.Provider value={profileClock}>
            {chat}
          </ProfileClock.Provider>
        )}
        {table.supported && !table.portrait && (
          <button
            className="text-button"
            onClick={() => table.choose(table.active === "3d" ? "flat" : "3d")}
          >
            {table.active === "3d" ? "换成平面牌桌" : "换成 3D 牌桌"}
          </button>
        )}
        <button
          className="text-button"
          aria-pressed={fullscreen.on}
          onClick={() => fullscreen.toggle()}
        >
          {fullscreen.on ? "退出全屏" : "全屏打牌"}
        </button>
        {fullscreen.on && onToggleSound && onToggleMusic && (
          <span className="topline-sound">
            <SoundToggles
              sound={sound}
              music={music}
              onSound={onToggleSound}
              onMusic={onToggleMusic}
            />
          </span>
        )}
        <button
          className="text-button"
          disabled={
            !network || !binding || switchingControl || v.status !== "RUNNING"
          }
          aria-busy={switchingControl}
          onClick={() => {
            setSwitchingControl(true);
            a.suspend("托管切换中，自动操作已关闭");
            emit("game:control", {
              matchId: v.matchId,
              bindingId: binding,
              mode: v.self.desiredControl === "AI" ? "HUMAN" : "AI",
            })
              .catch((e) => setError(e.message))
              .finally(() => {
                setSwitchingControl(false);
                if (!document.hidden && document.hasFocus()) a.resume();
              });
          }}
        >
          {v.self.desiredControl === "AI" ? "收回托管" : "交给假想妖托管"}
          <span className="control-level">
            （{botLevelLabel(AUTOPILOT_BOT_LEVEL)}）
          </span>
        </button>
      </div>
      {v.status === "ABORTED" && (
        <div className="takeover">
          <p>灯被风吹灭了。这一场不计入战绩，再点一盏吧。</p>
          <button className="primary" onClick={onNew}>
            重新点灯开桌
          </button>
        </div>
      )}
      {table.failure && (
        <p className="table-fallback-note" role="status">
          {table.failure === "slow"
            ? "这台设备上 3D 牌桌有些吃力，已换成平面牌桌；可在上方换回。"
            : "这台设备暂时无法显示 3D 牌桌，已换成平面牌桌。"}
        </p>
      )}
      <div
        className={`play-stage ${overlay ? "stage-3d" : ""}`}
        style={
          stageTop === null
            ? undefined
            : ({ "--hand-top": `${stageTop}px` } as CSSProperties)
        }
      >
        <div className="table-frame" inert={!!modal}>
          <ProfileClock.Provider value={profileClock}>
            <TableView view={v} table={table} hand={hand3d} />
          </ProfileClock.Provider>
          <CallStamps step={step} view={v} reasons={resultNames} />
          {held === hand.handId && hand.phase === "HAND_RESULT" && (
            <button className="result-skip" onClick={() => setHeld(null)}>
              查看结算
            </button>
          )}
        </div>
        <section
          className="hand-panel"
          inert={!!modal}
          ref={controls.region}
          tabIndex={-1}
          aria-label="我的手牌"
          onKeyDownCapture={controls.keydown}
        >
          <div className="hand-rack">
            <div className="action-row">
              <div className="action-hint">
                {target && d ? (
                  <ResponseSource source={target} prompt={actionPrompt} />
                ) : preview && selected !== null ? (
                  <WaitPreview tile={selected} preview={preview} />
                ) : (
                  actionPrompt
                )}
                {!preview &&
                  !selectedOption &&
                  Object.values(v.self.furiten).some(Boolean) && (
                    <span className="furiten">振听中，只能自摸</span>
                  )}
              </div>
              <div className="action-buttons">
                {time !== null && (
                  <span className={`countdown ${time <= 5 ? "urgent" : ""}`}>
                    {time}
                    <small>秒</small>
                  </span>
                )}
                {options.some((o) => o.type === "RIICHI_DISCARD") && (
                  <button
                    className={`secondary ${riichi ? "chosen" : ""}`}
                    disabled={!can}
                    aria-pressed={riichi}
                    onClick={() => a.toggleRiichi()}
                  >
                    立直
                  </button>
                )}
                {unique.map((type) => (
                  <button
                    key={type}
                    className={
                      type === "RON" || type === "TSUMO"
                        ? "primary win-button"
                        : "secondary"
                    }
                    disabled={
                      !can ||
                      (a.noCall && ["CHI", "PON", "DAIMINKAN"].includes(type))
                    }
                    title={
                      a.noCall && ["CHI", "PON", "DAIMINKAN"].includes(type)
                        ? "已开启不鸣牌"
                        : undefined
                    }
                    onClick={() =>
                      type === "PASS" ? a.pass() : a.open([type])
                    }
                  >
                    {actionNames[type]}
                  </button>
                ))}
                {options.some((o) => o.type === "DISCARD") && (
                  <button
                    className="primary discard-button"
                    disabled={!can || !selectedOption}
                    onClick={() => a.confirm()}
                  >
                    {riichi ? "立直并打出" : "打出"}
                  </button>
                )}
              </div>
            </div>
            <div className="own-hand">
              {ownTiles.map((t) => (
                <Tile
                  key={t}
                  tile={t}
                  selected={selected === t}
                  disabled={!can || !playable.has(t)}
                  onPointerDown={(e) => controls.tilePointerDown(e, t)}
                  onClick={(e) => controls.tileClick(e, t)}
                  style={place(t)}
                  mark={t === v.self.drawnTile}
                />
              ))}
            </div>
            <div className="hand-footer">
              <span>
                {own.riichi === "ESTABLISHED"
                  ? "已立直，可摸切、和牌或在满足条件时暗杠"
                  : "← → 选牌　Enter 打出　R 立直　C 吃　P 碰　K 杠　W 和　空格 过"}
              </span>
              <span>你是{wind(own.seatWind)}家</span>
            </div>
          </div>
          <div className="table-settings">
            <div
              className="table-controls"
              role="group"
              aria-label="牌桌操作设置"
            >
              <label>
                <input
                  type="checkbox"
                  checked={a.quick}
                  onChange={(e) =>
                    controls.preference("quick", e.target.checked)
                  }
                />
                快速出牌
              </label>
              <label title="摸到什么打什么；能和、能杠时停下等你">
                <input
                  type="checkbox"
                  checked={a.autoDiscard}
                  disabled={!a.autoDiscard && !a.canEnableAutomatic}
                  onChange={(e) => a.setAutomatic("discard", e.target.checked)}
                />
                自动摸切
              </label>
              <label title="他家打牌不吃、不碰、不杠；能荣和时仍会停下">
                <input
                  type="checkbox"
                  checked={a.noCall}
                  disabled={!a.noCall && !a.canEnableAutomatic}
                  onChange={(e) => a.setAutomatic("noCall", e.target.checked)}
                />
                不鸣牌
              </label>
            </div>
            <div
              className={`auto-status ${a.autoDiscard || a.noCall ? "enabled" : ""}`}
            >
              <span role="status" aria-live="polite">
                {a.autoStatus}
              </span>
              {(a.autoDiscard || a.noCall) && (
                <>
                  <button
                    className="secondary"
                    onClick={() => a.intervene()}
                    disabled={!can}
                  >
                    这一手我来
                  </button>
                  <button
                    className="text-button"
                    onClick={() => a.stopAutomatic()}
                  >
                    全部关闭
                  </button>
                </>
              )}
            </div>
          </div>
          {controls.quickHelp && (
            <div className="operation-help" role="status">
              快速出牌已开，点一下就打出。立直时仍要先选牌。
              <button
                className="text-button"
                onClick={controls.closeQuickHelp}
                aria-label="收起快速出牌说明"
              >
                知道了
              </button>
            </div>
          )}
          {controls.storageWarning && (
            <p role="status">{controls.storageWarning}</p>
          )}
        </section>
      </div>
      {modal && (
        <div className="modal-shade action-modal-shade">
          <section
            className="modal action-modal"
            ref={controls.dialog}
            role="dialog"
            aria-modal="true"
            aria-labelledby="action-modal-title"
            tabIndex={-1}
            onKeyDownCapture={controls.keydown}
            onKeyDown={controls.dialogKeydown}
          >
            <button
              className="close"
              data-cancel
              aria-label="取消"
              onClick={() => a.escape()}
            >
              ×
            </button>
            <h2 id="action-modal-title">
              {modal.passRon
                ? "这张能荣和，确定要过？"
                : `怎么${[...new Set(modal.options.map((o) => actionNames[o.type]))].join("／")}`}
            </h2>
            {time !== null && (
              <span
                className={`call-window-time ${time <= 3 ? "urgent" : ""}`}
                role="timer"
              >
                还剩 {time} 秒
              </span>
            )}
            {modal.passRon ? (
              <>
                <p>过掉之后会进入振听：本巡内（立直后则整局）不能再荣和。</p>
                <button
                  className="secondary"
                  data-cancel="ron"
                  onClick={() => a.escape()}
                >
                  不过，留着荣和
                </button>
                <button
                  className="primary"
                  disabled={!can}
                  onClick={() => a.confirm()}
                >
                  确定过
                </button>
              </>
            ) : (
              <>
                {target && !showMeldChoices && (
                  <ResponseSource
                    source={target}
                    prompt="选好后确认；取消不等于过"
                  />
                )}
                {!target && modal.options.some((o) => o.type === "TSUMO") && (
                  <p className="call-target">
                    {v.self.drawSource === "RINSHAN" ? "岭上开花" : "自摸"}：
                    {v.self.drawnTile !== null && (
                      <Tile tile={v.self.drawnTile} small />
                    )}
                  </p>
                )}

                {showMeldChoices ? (
                  <CallChoices
                    type={meldChoice}
                    target={target}
                    options={modal.options}
                    disabled={!can}
                    activeIndex={modal.index}
                    onConfirm={(o) => {
                      modal.index = modal.options.indexOf(o);
                      a.confirm();
                    }}
                  />
                ) : (
                  <div className="call-options">
                    {modal.options.map((o, i) => (
                      <button
                        className={`secondary ${i === modal.index ? "chosen" : ""}`}
                        key={o.optionId}
                        disabled={!can}
                        aria-label={`确认${actionNames[o.type]}${(o.consumedTiles ?? o.tiles ?? (o.tile === undefined ? [] : [o.tile])).map(tileName).join("、")}`}
                        onClick={() => {
                          modal.index = i;
                          a.confirm();
                        }}
                      >
                        <strong>{actionNames[o.type]}</strong>
                        {(
                          o.consumedTiles ??
                          o.tiles ??
                          (o.tile === undefined ? [] : [o.tile])
                        ).map((t) => (
                          <Tile key={t} tile={t} small />
                        ))}
                        <span>确认{actionNames[o.type]}</span>
                      </button>
                    ))}
                  </div>
                )}
                <button
                  className="text-button"
                  data-cancel
                  onClick={() => a.escape()}
                >
                  再想想
                </button>
              </>
            )}
          </section>
        </div>
      )}
      {hand.phase === "HAND_RESULT" &&
        v.lastHandResult &&
        held !== hand.handId && (
          <ResultDialog className="result-modal">
            <h2 id="result-title">
              {resultNames[v.lastHandResult.reason] ?? v.lastHandResult.reason}
            </h2>
            <p className="modal-sub">
              {wind(hand.roundWind)} {hand.roundNumber} 局 · {hand.honba} 本场
            </p>
            <HandResult
              key={v.lastHandResult.settlementId}
              result={v.lastHandResult}
              players={v.players}
              seats={hand.seats}
              viewer={self}
              indicators={hand.doraIndicators}
            />
            <p className="auto-next">
              {v.matchResult ? "稍后揭晓全场" : "下一局"}， {seconds} 秒
            </p>
          </ResultDialog>
        )}
      {finished && v.matchResult && (
        <ResultDialog className="final-modal">
          <h2 id="result-title">一场终了</h2>
          <p className="modal-sub">灯还亮着，谢谢同桌</p>
          <p className="muted">{endNames[v.matchResult.reason]}</p>
          <Standings
            matchId={v.matchId}
            viewer={self}
            members={v.players.map((p) => ({
              ...p,
              rank: v.matchResult!.ranks[p.seat],
              netPoints: v.matchResult!.netPoints[p.seat],
              rating: v.matchResult!.ratingChanges?.[p.seat],
            }))}
          />
          <RatingSummary change={v.matchResult.ratingChanges?.[self]} />
          {onHonors && <MatchAwards matchId={v.matchId} onOpen={onHonors} />}
          {(!network || resultError) && (
            <p className="account-error" role="alert">
              {network ? resultError : "连接中断，重连后可继续开桌"}
            </p>
          )}
          <div className="final-actions">
            <button className="secondary" onClick={onReplay}>
              看牌谱
            </button>
            {onRematch ? (
              <button
                className="primary"
                disabled={resultBusy}
                onClick={onRematch}
              >
                再来一场
              </button>
            ) : (
              <p>等房主再点一盏灯</p>
            )}
            <button
              className="text-button"
              disabled={resultBusy}
              onClick={onNew}
            >
              换张桌子
            </button>
            <button className="text-button" onClick={onHome}>
              返回首页
            </button>
          </div>
        </ResultDialog>
      )}
    </main>
  );
}

function ResultDialog({
  className,
  children,
}: {
  className: string;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className={`modal ${className}`}
      aria-labelledby="result-title"
      onCancel={(event) => event.preventDefault()}
    >
      {children}
    </dialog>
  );
}
