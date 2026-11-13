// F-5: the in-app browsers of Telegram, Instagram and friends have no camera and microphone access.
export function isEmbeddedBrowser(ua: string = navigator.userAgent, win: Record<string, unknown> = window as unknown as Record<string, unknown>): boolean {
  if (typeof win.TelegramWebviewProxy !== "undefined" || typeof win.TelegramWebview !== "undefined") return true;
  return /Telegram|Instagram|FBAN|FBAV|Line\/|MicroMessenger|; wv\)/i.test(ua);
}

export function lacksMediaDevices(nav: { mediaDevices?: unknown } = navigator): boolean {
  return !nav.mediaDevices;
}
