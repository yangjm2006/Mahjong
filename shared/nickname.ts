/** maxLength in HTML counts UTF-16 units. The game counts NFC code points. */
export const NICKNAME_INPUT_LIMIT = 256;
export const NICKNAME_LIMIT = 16;

export function nicknameInfo(raw: string) {
  const value = raw.trim().normalize("NFC");
  const length = [...value].length;
  const error = /[\p{Cc}\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/u.test(
    raw,
  )
    ? "名字不能含换行或方向控制字符"
    : length === 0
      ? "请输入名字"
      : length > NICKNAME_LIMIT || raw.length > NICKNAME_INPUT_LIMIT
        ? "名字最多 16 个字符"
        : "";
  return { value, length, error };
}
