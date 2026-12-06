// The voice (pocket Efi §16): the three voices of app_settings.voices (the action `voices`; the client does not read
// app_settings), each with «послушать». A preview is voice_preview → the queued line through fetchTts, played in its
// own short AudioContext: the voice session is not touched. Picking saves profiles.voice_key.
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Volume2 } from "lucide-react";
import { ApiError, appAction, fetchTts } from "../../shared/lib/api";
import { supabase } from "../../shared/lib/supabase";
import type { VoiceOption } from "../../types/db";
import { useStage } from "../stage/store";

async function token(): Promise<string> {
  const { data } = await supabase().auth.getSession();
  const tok = data.session?.access_token;
  if (!tok) throw new ApiError("unauthorized", "no session", 401);
  return tok;
}

/** The voices to choose from; they change only with a deploy, so they are read once a session. */
export function useVoices() {
  return useQuery({
    queryKey: ["voices"],
    staleTime: Infinity,
    queryFn: async (): Promise<VoiceOption[]> => (await appAction<{ voices: VoiceOption[] }>("voices", {}, await token())).voices,
  });
}

export function VoicePicker({ value, onPick }: { value: string; onPick(key: string): void }) {
  const { t } = useTranslation();
  const voices = useVoices();
  const [busy, setBusy] = useState<string | null>(null);
  const playing = useRef<AudioContext | null>(null);

  useEffect(() => () => void playing.current?.close().catch(() => {}), []);

  async function listen(key: string) {
    void playing.current?.close().catch(() => {});
    // Made inside the tap: iOS lets a context play only from a gesture.
    const ctx = new AudioContext();
    playing.current = ctx;
    void ctx.resume().catch(() => {});
    setBusy(key);
    try {
      const tok = await token();
      const { tts_id } = await appAction<{ tts_id: string }>("voice_preview", { voice_key: key }, tok);
      const audio = await ctx.decodeAudioData(await fetchTts(tts_id, tok));
      if (playing.current !== ctx) return;
      const src = ctx.createBufferSource();
      src.buffer = audio;
      src.connect(ctx.destination);
      src.onended = () => void ctx.close().catch(() => {});
      src.start();
    } catch (e) {
      void ctx.close().catch(() => {});
      const limited = e instanceof ApiError && e.code === "rate_limited";
      useStage.getState().showToast(t(limited ? "settings_page.preview_limited" : "settings_page.preview_failed"));
    } finally {
      setBusy((b) => (b === key ? null : b));
    }
  }

  if (voices.isError) return <p className="t-small text-s-ink-3">{t("settings_page.voices_failed")}</p>;
  return (
    <div role="radiogroup" aria-label={t("settings_page.row.voice")} className="flex flex-col gap-1">
      {(voices.data ?? []).map((v) => (
        <div key={v.key} className="flex items-center gap-2 min-h-[44px] pl-3 pr-1 rounded-[12px] bg-stage">
          <label className="flex-1 flex items-center gap-3 min-h-[44px] cursor-pointer">
            <input
              type="radio"
              name="voice"
              checked={value === v.key}
              onChange={() => onPick(v.key)}
              className="w-5 h-5 accent-[var(--accent)]"
            />
            <span>{v.label}</span>
          </label>
          <button
            type="button"
            onClick={() => void listen(v.key)}
            disabled={busy === v.key}
            aria-label={t("settings_page.listen_label", { voice: v.label })}
            className="min-h-[40px] px-3 rounded-full inline-flex items-center gap-1.5 text-[14px] font-semibold text-s-ink-2 hover:text-s-ink disabled:opacity-50"
          >
            <Volume2 size={16} strokeWidth={1.75} aria-hidden="true" />
            {t("settings_page.listen")}
          </button>
        </div>
      ))}
    </div>
  );
}
