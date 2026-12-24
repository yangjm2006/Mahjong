import type { HonorId } from "./honors.ts";
import { chatText } from "./chat.ts";
import type { EmoteId } from "./emotes.ts";
export { EMOTES as TABLE_EMOTES, type EmoteId } from "./emotes.ts";

export const TABLE_PHRASES = {
  hello: "大家好，请多指教！",
  ready: "准备好了！",
  wait: "稍等我一下",
  relax: "不着急，慢慢来",
  nice: "打得漂亮！",
  close: "好险，差一点！",
  thanks: "谢谢啦！",
  sorry: "不好意思",
  again: "再来一场吗？",
  bye: "辛苦了，下次见！",
} as const;

export type TableContent =
  | { kind: "phrase"; id: keyof typeof TABLE_PHRASES }
  | { kind: "emote"; id: EmoteId }
  | { kind: "text"; text: string };

export const TABLE_CHAT_LIMIT = 80;
export const TABLE_CHAT_COOLDOWN = 1500;
export function tableText(raw: string) {
  const value = chatText(raw.replace(/[\r\n]+/g, " "));
  if (value.length > TABLE_CHAT_LIMIT)
    value.error = "每条消息最多 " + TABLE_CHAT_LIMIT + " 字";
  return value;
}

export interface TableScope {
  roomId: string;
  lobbyGeneration: number;
  memberId: string;
}
export interface TableMessage {
  id: string;
  roomId: string;
  lobbyGeneration: number;
  sender: {
    memberId: string;
    displayName: string;
    avatarId?: string;
    titleId?: HonorId;
  };
  sentAt: number;
  content: TableContent;
}
