import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { ChatMessage, ChatPage, ChatSummary } from "../../shared/social";
import { CHAT_PAGE_SIZE } from "../../shared/chat";
import { api } from "./api";

/** Mounted with key=chat.id. One page request at a time keeps both cursors stable. */
export function useChat(chat: ChatSummary, refresh: () => Promise<void>) {
  const url = "/chats/" + chat.id;
  const [items, setItems] = useState<ChatMessage[] | null>(null);
  const [error, setError] = useState("");
  const failed = useRef<"older" | "newer" | "latest">("newer");
  const [loading, setLoading] = useState(false);
  const [more, setMore] = useState(false);
  const [pinned, setPinned] = useState(true);
  const scroller = useRef<HTMLDivElement>(null);
  const end = useRef<HTMLDivElement>(null);
  const request = useRef<AbortController | null>(null);
  const pinnedRef = useRef(true);
  const initialRead = useRef(chat.readThrough);
  const initialUnread = useRef(chat.unread);
  const position = useRef<
    { height: number; top: number } | "first" | "end" | null
  >(null);
  const tail = items?.at(-1)?.seq ?? 0;
  const path = url + "/messages";
  useEffect(
    () => () => {
      request.current?.abort();
      request.current = null;
    },
    [],
  );

  const onScroll = useCallback(() => {
    const el = scroller.current;
    if (!el) return;
    pinnedRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
    setPinned(pinnedRef.current);
  }, []);
  function scrollEnd() {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
    onScroll();
  }
  // Keep the latest message visible when the inline sticker tray changes height.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const observer = new ResizeObserver(() => {
      if (pinnedRef.current) el.scrollTop = el.scrollHeight;
      onScroll();
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [onScroll]);

  const load = useCallback(
    async (direction: "older" | "newer" | "latest" = "newer") => {
      if (request.current) return;
      const ctrl = new AbortController();
      request.current = ctrl;
      setLoading(true);
      setError("");
      const older = direction === "older";
      const reset = !items || direction === "latest";
      const startAtUnread =
        !items &&
        chat.unread > 0 &&
        chat.lastSeq - chat.readThrough > CHAT_PAGE_SIZE;
      const query = startAtUnread
        ? "?after=" + chat.readThrough
        : reset || !items.length
          ? ""
          : older
            ? "?before=" + items[0].seq
            : "?after=" + tail;
      try {
        const data = await api<ChatPage>(
          path + query,
          "GET",
          undefined,
          {},
          { signal: ctrl.signal },
        );
        if (ctrl.signal.aborted) return;
        const el = scroller.current;
        if (older && el) {
          position.current = { height: el.scrollHeight, top: el.scrollTop };
        } else if (!items) {
          position.current = "first";
        } else if (direction === "latest" || (pinnedRef.current && !more)) {
          position.current = "end";
        }
        if (!older) setMore(data.hasLater);
        setItems(
          reset
            ? data.items
            : older
              ? [...data.items, ...items]
              : [...items, ...data.items],
        );
      } catch (e) {
        if (!ctrl.signal.aborted) {
          failed.current = direction;
          setError((e as Error).message);
          if ((e as { status?: number }).status === 404) void refresh();
        }
      } finally {
        if (request.current === ctrl) {
          request.current = null;
          setLoading(false);
        }
      }
    },
    [
      chat.lastSeq,
      chat.readThrough,
      chat.unread,
      items,
      more,
      path,
      tail,
      refresh,
    ],
  );
  useEffect(() => {
    if (!loading && !error && !more && (!items || tail < chat.lastSeq))
      void load();
  }, [chat.lastSeq, error, items, load, loading, more, tail]);

  useEffect(() => {
    if (!error) return;
    const retry = () => {
      if (document.visibilityState === "visible") void load(failed.current);
    };
    const timer = setTimeout(retry, 5000);
    window.addEventListener("online", retry);
    document.addEventListener("visibilitychange", retry);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("online", retry);
      document.removeEventListener("visibilitychange", retry);
    };
  }, [error, load]);

  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el || !items) return;
    const anchor = position.current;
    position.current = null;
    if (anchor === "first") {
      const line = el.querySelector<HTMLElement>(".chat-unread-line");
      if (line) el.scrollTop = line.offsetTop;
      else el.scrollTop = el.scrollHeight;
    } else if (anchor === "end") el.scrollTop = el.scrollHeight;
    else if (anchor)
      el.scrollTop = anchor.top + el.scrollHeight - anchor.height;
    onScroll();
  }, [items, onScroll]);

  // Observe the end of the rendered page in the viewport, including clipping by
  // the message pane. A background tab or a user reading history never acks new text.
  const incoming = items?.findLast((m) => !m.mine)?.seq ?? 0;
  useEffect(() => {
    const marker = end.current;
    if (!marker || incoming <= chat.readThrough) return;
    let visible = false,
      sending = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const controller = new AbortController();
    const mark = async () => {
      if (
        sending ||
        !visible ||
        document.visibilityState !== "visible" ||
        controller.signal.aborted
      )
        return;
      sending = true;
      try {
        await api(
          url + "/read",
          "POST",
          { through: incoming },
          {},
          { signal: controller.signal },
        );
        if (!controller.signal.aborted) void refresh();
      } catch (e) {
        if (controller.signal.aborted) return;
        sending = false;
        if ((e as { status?: number }).status === 404) void refresh();
        else retry = setTimeout(mark, 5000);
      }
    };
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      if (visible) void mark();
    });
    observer.observe(marker);
    document.addEventListener("visibilitychange", mark);
    return () => {
      observer.disconnect();
      controller.abort();
      clearTimeout(retry);
      document.removeEventListener("visibilitychange", mark);
    };
  }, [url, incoming, chat.readThrough, refresh]);

  return {
    items,
    loading,
    error,
    more,
    scroller,
    end,
    onScroll,
    load,
    scrollEnd,
    pinned,
    retry: () => load(failed.current),
    firstUnread:
      initialUnread.current && items && items[0]?.seq <= initialRead.current + 1
        ? items?.find((m) => !m.mine && m.seq > initialRead.current)?.seq
        : undefined,
  };
}
