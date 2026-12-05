import { useEffect, useRef, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { AlertCircle, ArrowUp } from "lucide-react";
import { useStage } from "../stage/store";
import { MAX_TEXT, useSend } from "./useSend";
import { useChat, type Bubble } from "./store";

function BubbleView({ b }: { b: Bubble }) {
  const { t } = useTranslation();
  if (b.role === "user") {
    return (
      <li className="self-end max-w-[85%]">
        <span className="sr-only">{t("chat.you")}: </span>
        <p className="bg-ink text-white rounded-[20px] rounded-br-[6px] px-4 py-2.5 t-body whitespace-pre-wrap break-words">{b.text}</p>
      </li>
    );
  }
  return (
    <li className="self-start max-w-[85%]">
      <p className={`rounded-[20px] rounded-bl-[6px] px-4 py-2.5 t-body whitespace-pre-wrap break-words ${b.error ? "bg-surface text-danger flex gap-2 items-start" : "bg-accent-soft text-ink"}`}>
        {b.error && <AlertCircle size={18} strokeWidth={1.75} className="mt-[3px] shrink-0" aria-hidden="true" />}
        <span>{b.text || "…"}</span>
      </p>
    </li>
  );
}

/** Conversation feed and the text input (F-12). On the phone it lives in a sheet, on the laptop in the right column. */
export function ConversationPanel({ showHeader = true }: { showHeader?: boolean }) {
  const { t } = useTranslation();
  const bubbles = useChat((s) => s.bubbles);
  const busy = useChat((s) => s.busy);
  const inFrame = useStage((s) => s.inFrame);
  const send = useSend();
  const [draft, setDraft] = useState("");
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView?.({ block: "end" });
  }, [bubbles]);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (await send(draft)) setDraft("");
  }

  return (
    <div className="flex flex-col h-full min-h-0">
      {showHeader && <h2 className="px-5 pt-5 pb-3 font-display font-extrabold text-[18px] tracking-[-0.02em]">{t("chat.title")}</h2>}
      <ol role="log" aria-live="polite" aria-label={t("chat.title")} className="flex-1 min-h-0 overflow-y-auto px-5 py-2 flex flex-col gap-2">
        {bubbles.length === 0 && <li className="t-small text-ink-3">{t("chat.empty")}</li>}
        {bubbles.map((b) => <BubbleView key={b.id} b={b} />)}
        <div ref={endRef} />
      </ol>
      {!inFrame && (
        <form onSubmit={onSubmit} className="px-4 pt-2 pb-4 flex items-center gap-2" aria-label={t("chat.title")}>
          <input
            id="chat-input"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            maxLength={MAX_TEXT}
            placeholder={t("chat.placeholder")}
            aria-label={t("chat.placeholder")}
            autoComplete="off"
            className="flex-1 min-w-0 min-h-[48px] rounded-full border border-line bg-surface px-4 text-ink placeholder:text-ink-3"
          />
          <button
            type="submit"
            disabled={busy || [...draft.trim()].length < 2}
            aria-label={t("chat.send")}
            className="b3d b3d-accent w-12 h-12 rounded-full bg-accent text-on-accent inline-flex items-center justify-center shrink-0 disabled:opacity-40"
          >
            <ArrowUp size={20} strokeWidth={2.4} />
          </button>
        </form>
      )}
      {!inFrame && <p className="px-5 pb-4 t-small text-ink-3 text-center hidden lg:block">{t("chat.hint")}</p>}
    </div>
  );
}
