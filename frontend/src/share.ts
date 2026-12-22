type Sharing = {
  share?: (data: ShareData) => Promise<void>;
  clipboard?: Pick<Clipboard, "writeText">;
};

/** Canceling the system share sheet must not change a user's clipboard. */
export async function shareText(
  value: string,
  title?: string,
  device: Sharing = navigator,
): Promise<"shared" | "copied" | "cancelled" | "manual"> {
  if (title && device.share) {
    try {
      await device.share({ title, url: value });
      return "shared";
    } catch (error) {
      if ((error as Error).name === "AbortError") return "cancelled";
    }
  }
  try {
    if (!device.clipboard) return "manual";
    await device.clipboard.writeText(value);
    return "copied";
  } catch {
    return "manual";
  }
}
