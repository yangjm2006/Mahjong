/** Count Unicode code points, including line breaks, consistently on both ends. */
export const CHAT_MAX_LENGTH = 500;
export const CHAT_PAGE_SIZE = 30;

export function chatText(raw: string) {
  const text = raw.replace(/\r\n?/g, "\n").trim();
  const length = Array.from(text).length;
  const error =
    !text || !/[^\s\p{Cf}]/u.test(text)
      ? "请输入消息"
      : length > CHAT_MAX_LENGTH
        ? `每条消息最多 ${CHAT_MAX_LENGTH} 字`
        : /[\p{Cc}\p{Cs}\u202a-\u202e\u2066-\u2069]/u.test(
              text.replace(/\n/g, ""),
            )
          ? "消息里有不支持的字符"
          : "";
  return { text, length, error };
}
