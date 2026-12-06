import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { X } from "lucide-react";
import { supabase } from "../../shared/lib/supabase";
import { useAuth } from "../auth/AuthProvider";
import { daySummariesQuery, type DaySummary } from "./memoryQueries";

const DAY = new Intl.DateTimeFormat("ru-RU", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });

/** "2026-12-02" → «среда, 2 декабря» (the date is the blogger's local day, read as is). */
export function dayLabel(day: string): string {
  return DAY.format(new Date(`${day}T00:00:00Z`));
}

/** F-54a: what Efi remembers of the last days; the blogger reads and deletes the summaries (RLS: select and delete own). */
export function DaySummaries({ bare = false }: { bare?: boolean } = {}) {
  const { t } = useTranslation();
  const { userId } = useAuth();
  const qc = useQueryClient();
  const query = daySummariesQuery(userId);
  const summaries = useQuery(query);
  const forget = useMutation({
    mutationFn: async (id: number) => {
      const { error } = await supabase().from("day_summaries").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: (_d, id) => qc.setQueryData<DaySummary[]>(query.queryKey, (old) => (old ?? []).filter((s) => s.id !== id)),
  });
  const list = summaries.data ?? [];
  return (
    <div>
      {!bare && <h2 className="font-semibold mb-1">{t("settings.memory_days")}</h2>}
      <p className="t-small text-s-ink-3 mb-3">{t("settings.memory_days_hint")}</p>
      {summaries.isSuccess && list.length === 0 && <p className="t-body text-s-ink-2">{t("settings.memory_days_empty")}</p>}
      <ul className="flex flex-col gap-2" data-testid="day-summaries">
        {list.map((s) => {
          const day = dayLabel(s.day);
          return (
            <li key={s.id} className="flex items-start gap-2 rounded-[12px] bg-stage-2 pl-3">
              <span className="flex-1 py-2">
                <span className="block t-small text-s-ink-3">{day}</span>
                <span className="block t-body">{s.text}</span>
              </span>
              <button
                type="button"
                onClick={() => forget.mutate(s.id)}
                disabled={forget.isPending}
                aria-label={t("settings.memory_days_forget", { day })}
                className="w-11 h-11 shrink-0 inline-flex items-center justify-center rounded-[12px] text-s-ink-3 hover:text-s-ink"
              >
                <X size={18} strokeWidth={1.75} />
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
