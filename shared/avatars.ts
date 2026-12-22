export const AVATARS = [
  { id: "bamboo", name: "青竹", symbol: "竹", color: "#386b54" },
  { id: "plum", name: "梅花", symbol: "梅", color: "#a55a64" },
  { id: "orchid", name: "幽兰", symbol: "兰", color: "#666796" },
  { id: "chrysanthemum", name: "秋菊", symbol: "菊", color: "#a57837" },
  { id: "pine", name: "松风", symbol: "松", color: "#356861" },
  { id: "moon", name: "明月", symbol: "月", color: "#656c83" },
  { id: "cloud", name: "流云", symbol: "云", color: "#5e8290" },
  { id: "mountain", name: "远山", symbol: "山", color: "#607053" },
  { id: "river", name: "清川", symbol: "川", color: "#467b9b" },
  { id: "snow", name: "初雪", symbol: "雪", color: "#7d899a" },
  { id: "sun", name: "朝日", symbol: "日", color: "#ae6546" },
  { id: "crane", name: "白鹤", symbol: "鹤", color: "#7d6862" },
] as const;
export const DEFAULT_AVATAR = "bamboo";
export type AvatarId = (typeof AVATARS)[number]["id"];
export const UPLOADED_AVATAR_PATTERN =
  /^upload_[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export const AVATAR_SIZE = 256;
export const AVATAR_MAX_UPLOAD_BYTES = 300 * 1024;
/** Source photos are only decoded and cropped in the browser, so phone originals are fine. */
export const AVATAR_MAX_SOURCE_BYTES = 30 * 1024 * 1024;
