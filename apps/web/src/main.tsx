import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./i18n";
import "./index.css";
import { initAccent } from "./shared/lib/accent";
import { prepareTelegram } from "./shared/lib/telegram";
import { App } from "./app/App";
import { TelegramUnavailable } from "./app/TelegramUnavailable";

initAccent();

async function boot() {
  // Opened by Telegram as a Mini App (F-4a, F-4c): its script comes first, the app needs it to sign in and to know
  // its rules there. A browser skips this at once. Telegram without its script gets a «try again», not a browser mode.
  const mode = await prepareTelegram();
  createRoot(document.getElementById("root")!).render(<StrictMode>{mode === "failed" ? <TelegramUnavailable /> : <App />}</StrictMode>);
}

void boot();
