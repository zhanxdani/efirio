import { useEffect, useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Button } from "../../shared/ui/Button";
import { supabase } from "../../shared/lib/supabase";
import { useAuth } from "../auth/AuthProvider";
import { useProfile } from "../auth/useProfile";
import { useStage } from "../stage/store";

const field = "w-full min-h-[44px] rounded-[12px] bg-stage-2 px-3 text-s-ink placeholder:text-s-ink-3";
const IG = /^@?[A-Za-z0-9._]{1,30}$/;

/** The content profile (F-33, F-50): niche, blog tone, own Instagram, the morning digest time. These columns are
 *  the client's to change under RLS (stage 0 grants). */
export function ContentProfileForm() {
  const { t } = useTranslation();
  const { userId } = useAuth();
  const profile = useProfile().data;
  const qc = useQueryClient();
  const [niche, setNiche] = useState("");
  const [tone, setTone] = useState("");
  const [ig, setIg] = useState("");
  const [digest, setDigest] = useState("09:00");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!profile) return;
    setNiche(profile.niche ?? "");
    setTone(profile.blog_tone ?? "");
    setIg(profile.ig_username ? `@${profile.ig_username.replace(/^@/, "")}` : "");
    setDigest((profile.digest_time ?? "09:00").slice(0, 5));
  }, [profile]);

  const igOk = !ig.trim() || IG.test(ig.trim());

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!userId || !igOk) return;
    setSaving(true);
    const patch = {
      niche: niche.trim() || null,
      blog_tone: tone.trim() || null,
      ig_username: ig.trim() ? ig.trim().replace(/^@/, "") : null,
      digest_time: digest,
    };
    const { error } = await supabase().from("profiles").update(patch).eq("id", userId);
    setSaving(false);
    if (error) {
      useStage.getState().showToast(t("chat.error.unknown"));
      return;
    }
    await qc.invalidateQueries({ queryKey: ["profile", userId] });
    useStage.getState().showToast(t("toast.profile_saved"));
  }

  return (
    <form onSubmit={save} className="flex flex-col gap-3" aria-label={t("settings.content")}>
      <label className="flex flex-col gap-1">
        <span className="t-small text-s-ink-2">{t("settings.niche")}</span>
        <input value={niche} onChange={(e) => setNiche(e.target.value)} maxLength={120} placeholder={t("settings.niche_hint")} className={field} />
      </label>
      <label className="flex flex-col gap-1">
        <span className="t-small text-s-ink-2">{t("settings.blog_tone")}</span>
        <input value={tone} onChange={(e) => setTone(e.target.value)} maxLength={120} placeholder={t("settings.blog_tone_hint")} className={field} />
      </label>
      <label className="flex flex-col gap-1">
        <span className="t-small text-s-ink-2">{t("settings.instagram")}</span>
        <input value={ig} onChange={(e) => setIg(e.target.value)} maxLength={31} placeholder="@username" className={field} aria-invalid={!igOk} />
        {!igOk && <span className="t-small text-s-danger">{t("settings.instagram_bad")}</span>}
      </label>
      <label className="flex flex-col gap-1">
        <span className="t-small text-s-ink-2">{t("settings.digest_time")}</span>
        <input type="time" value={digest} onChange={(e) => setDigest(e.target.value)} className={`${field} tnum`} required />
      </label>
      <Button type="submit" variant="secondary" disabled={saving || !igOk} className="self-start">{t("settings.save")}</Button>
    </form>
  );
}
