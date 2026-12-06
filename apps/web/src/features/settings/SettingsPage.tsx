// One settings page (pocket Efi §16): in the phone's menu sheet and in the laptop's settings scene; only the frame
// differs. Groups «Эфи», «Блог», «Рацион», «Вид», «Память», «Аккаунт»; an arrow row opens in place and one is open at
// a time (no second level of pages, SPEC §11.1); switches change at once and go back with a toast if the save failed.
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  AtSign, Bell, Brain, Droplet, Eye, FileText, Heart, MessageCircle, Mic, Ruler, User, UserRound, Users, Utensils, Volume2,
} from "lucide-react";
import { DEFAULT_ACCENT, readStoredAccent } from "../../shared/lib/accent";
import { isAccent } from "../../types/db";
import { useAuth } from "../auth/AuthProvider";
import { type ProfilePatch, useProfile, useSetAccent, useSetProfileField, useSetWalkie } from "../auth/useProfile";
import { NutritionForm } from "../ration/forms";
import { saveNutrition, useRation } from "../ration/store";
import { CompetitorsForm } from "../research/ResearchScene";
import { useResearch } from "../research/store";
import { useStage } from "../stage/store";
import { AccentPicker } from "./AccentPicker";
import { AccountSection } from "./AccountSection";
import { ContentProfileForm } from "./ContentProfileForm";
import { DaySummaries } from "./DaySummaries";
import { MemoryFacts } from "./MemoryFacts";
import { daySummariesQuery, memoryFactsQuery } from "./memoryQueries";
import { NameField, TonePicker } from "./ProfileFields";
import { Group, ArrowRow, BlockRow, SwitchRow } from "./rows";
import { useVoices, VoicePicker } from "./VoicePicker";

export type SettingsRow = "assistant" | "name" | "voice" | "tone" | "blog" | "competitors" | "nutrition" | "memory" | "days";

export function SettingsPage({ open: initial }: { open?: SettingsRow }) {
  const { t } = useTranslation();
  const { userId } = useAuth();
  const [open, setOpen] = useState<SettingsRow | null>(initial ?? null);
  const toggle = (row: SettingsRow) => setOpen((o) => (o === row ? null : row));

  const profile = useProfile().data;
  const setField = useSetProfileField();
  const setWalkie = useSetWalkie();
  const setAccent = useSetAccent();
  const voices = useVoices().data ?? [];
  const facts = useQuery(memoryFactsQuery(userId)).data;
  const days = useQuery(daySummariesQuery(userId)).data;
  const competitors = useResearch((s) => s.view?.competitors.length);
  const nutrition = useRation((s) => s.profile);
  const coaching = useRation((s) => s.view?.coaching ?? true);
  const inFrame = useStage((s) => s.inFrame);

  const notSaved = () => useStage.getState().showToast(t("settings_page.not_saved"));
  const save = (patch: ProfilePatch) => setField.mutate(patch, { onError: notSaved });

  const accent = isAccent(profile?.accent) ? profile.accent : readStoredAccent() ?? DEFAULT_ACCENT;
  const name = profile?.display_name ?? profile?.first_name ?? "";
  const voice = voices.find((v) => v.key === profile?.voice_key)?.label;
  const niche = [profile?.niche, profile?.blog_tone].filter((x): x is string => !!x?.trim()).join(" · ");
  const ig = profile?.ig_username ? `@${profile.ig_username.replace(/^@/, "")}` : undefined;
  const digest = profile?.digest_time ? profile.digest_time.slice(0, 5) : undefined;
  const row = (key: string) => t(`settings_page.row.${key}`);

  return (
    <div className="flex flex-col gap-5">
      <Group title={t("settings_page.group.efi")}>
        <ArrowRow icon={User} title={row("assistant")} value={profile?.assistant_name} expanded={open === "assistant"} onToggle={() => toggle("assistant")}>
          {profile && <NameField label={row("assistant")} initial={profile.assistant_name} onSave={(n) => save({ assistant_name: n })} />}
        </ArrowRow>
        <ArrowRow icon={UserRound} title={row("name")} value={name || undefined} expanded={open === "name"} onToggle={() => toggle("name")}>
          {profile && <NameField label={row("name")} initial={name} onSave={(n) => save({ display_name: n })} />}
        </ArrowRow>
        <ArrowRow icon={Volume2} title={row("voice")} hint={row("voice_hint")} value={voice} expanded={open === "voice"} onToggle={() => toggle("voice")}>
          {profile && <VoicePicker value={profile.voice_key} onPick={(k) => save({ voice_key: k })} />}
        </ArrowRow>
        <ArrowRow
          icon={Heart}
          title={row("tone")}
          value={profile ? t(`settings_page.tone.${profile.tone}`) : undefined}
          expanded={open === "tone"}
          onToggle={() => toggle("tone")}
        >
          {profile && <TonePicker value={profile.tone} onChange={save} />}
        </ArrowRow>
        <SwitchRow
          icon={Mic}
          title={row("walkie")}
          hint={row("walkie_hint")}
          checked={profile?.walkie_mode ?? false}
          onChange={(on) => setWalkie.mutate(on, { onError: notSaved })}
        />
      </Group>

      <Group title={t("settings_page.group.blog")}>
        {/* The three rows are one form (niche, blog tone, @username, digest time): any of them opens it under the third. */}
        <ArrowRow icon={FileText} title={row("niche")} value={niche || undefined} expanded={open === "blog"} onToggle={() => toggle("blog")} />
        <ArrowRow icon={AtSign} title={row("instagram")} value={ig} expanded={open === "blog"} onToggle={() => toggle("blog")} />
        <ArrowRow icon={Bell} title={row("digest")} value={digest} expanded={open === "blog"} onToggle={() => toggle("blog")}>
          <ContentProfileForm />
        </ArrowRow>
        <ArrowRow
          icon={Users}
          title={row("competitors")}
          value={competitors === undefined ? undefined : String(competitors)}
          expanded={open === "competitors"}
          onToggle={() => toggle("competitors")}
        >
          <CompetitorsForm />
        </ArrowRow>
      </Group>

      <Group title={t("settings_page.group.ration")}>
        {/* §10.3: after a risk, coaching comes back only here */}
        <SwitchRow
          icon={Utensils}
          title={row("coaching")}
          hint={t("ration.form.coaching_hint")}
          checked={coaching}
          onChange={(on) => void saveNutrition({ coaching: on }).catch(notSaved)}
          testId="coaching-switch"
        />
        <ArrowRow icon={Ruler} title={row("nutrition")} expanded={open === "nutrition"} onToggle={() => toggle("nutrition")}>
          <NutritionForm initial={nutrition} />
        </ArrowRow>
      </Group>

      <Group title={t("settings_page.group.look")}>
        <SwitchRow
          icon={Eye}
          title={row("in_frame")}
          hint={row("in_frame_hint")}
          checked={inFrame}
          onChange={(on) => useStage.getState().setInFrame(on)}
        />
        <BlockRow icon={Droplet} title={row("accent")}>
          <AccentPicker value={accent} onChange={(a) => setAccent.mutate(a, { onError: notSaved })} />
        </BlockRow>
      </Group>

      <Group title={t("settings_page.group.memory")}>
        <ArrowRow
          icon={Brain}
          title={row("memory")}
          value={facts ? String(facts.length) : undefined}
          expanded={open === "memory"}
          onToggle={() => toggle("memory")}
        >
          <MemoryFacts bare />
        </ArrowRow>
        <ArrowRow
          icon={MessageCircle}
          title={row("days")}
          value={days ? t("settings_page.days", { count: days.length }) : undefined}
          expanded={open === "days"}
          onToggle={() => toggle("days")}
        >
          <DaySummaries bare />
        </ArrowRow>
      </Group>

      <Group title={t("settings_page.group.account")}>
        <AccountSection />
      </Group>
    </div>
  );
}
