export const formatName = (f: string) =>
  f === "HANCHAN" ? "半庄战" : "东风战";

export const modeName = (m: string) =>
  m === "AI_PRACTICE" ? "假想妖陪练" : "好友场";

export const actionNames: Record<string, string> = {
  DISCARD: "打出",
  RIICHI_DISCARD: "立直并打出",
  TSUMO: "自摸",
  RON: "荣和",
  PASS: "过",
  PON: "碰",
  CHI: "吃",
  ANKAN: "暗杠",
  KAKAN: "加杠",
  DAIMINKAN: "明杠",
  ABORT_KYUUSHU: "九种九牌",
};
export const resultNames: Record<string, string> = {
  TSUMO: "自摸",
  RON: "荣和",
  EXHAUSTIVE_DRAW: "荒牌流局",
  NAGASHI_MANGAN: "流局满贯",
  ABORT_KYUUSHU: "九种九牌",
  ABORT_FOUR_WINDS: "四风连打",
  ABORT_FOUR_RIICHI: "四家立直",
  ABORT_FOUR_KANS: "四杠散了",
  ABORT_TRIPLE_RON: "三家和",
};

export const signedPoints = (n: number) =>
  `${n > 0 ? "+" : ""}${n.toLocaleString()}`;
