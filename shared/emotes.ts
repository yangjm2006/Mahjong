/** Stable message IDs shared by the table and private conversations. */
export const EMOTES = {
  wave: "招手",
  bow: "鞠躬",
  heart: "比心",
  cheer: "加油",
  laugh: "大笑",
  wow: "震惊",
  sweat: "汗颜",
  cry: "泪奔",
  think: "思考",
  tea: "喝茶",
  sleepy: "困了",
  luck: "好运",
} as const;

export type EmoteId = keyof typeof EMOTES;
export const EMOTE_IDS = Object.keys(EMOTES) as EmoteId[];

export function isEmoteId(value: unknown): value is EmoteId {
  return typeof value === "string" && Object.hasOwn(EMOTES, value);
}

export function emotePreview(id: EmoteId) {
  return `[${EMOTES[id]}]`;
}
