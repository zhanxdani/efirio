import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { X } from "lucide-react";
import { supabase } from "../../shared/lib/supabase";
import { useAuth } from "../auth/AuthProvider";
import { memoryFactsQuery, type Fact } from "./memoryQueries";

/** F-54: what the assistant remembered; the blogger sees and deletes it here (RLS: select and delete own rows). */
export function MemoryFacts({ bare = false }: { bare?: boolean } = {}) {
  const { t } = useTranslation();
  const { userId } = useAuth();
  const qc = useQueryClient();
  const query = memoryFactsQuery(userId);
  const facts = useQuery(query);
  const forget = useMutation({
    mutationFn: async (id: number) => {
      const { error } = await supabase().from("memory_facts").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: (_d, id) => qc.setQueryData<Fact[]>(query.queryKey, (old) => (old ?? []).filter((f) => f.id !== id)),
  });
  const list = facts.data ?? [];
  return (
    <div>
      {!bare && <h2 className="font-semibold mb-1">{t("settings.memory")}</h2>}
      <p className="t-small text-s-ink-3 mb-3">{t("settings.memory_hint")}</p>
      {facts.isSuccess && list.length === 0 && <p className="t-body text-s-ink-2">{t("settings.memory_empty")}</p>}
      <ul className="flex flex-col gap-2" data-testid="memory-facts">
        {list.map((f) => (
          <li key={f.id} className="flex items-center gap-2 rounded-[12px] bg-stage-2 pl-3">
            <span className="flex-1 t-body py-2">{f.text}</span>
            <button
              type="button"
              onClick={() => forget.mutate(f.id)}
              disabled={forget.isPending}
              aria-label={t("settings.memory_forget", { text: f.text })}
              className="w-11 h-11 shrink-0 inline-flex items-center justify-center rounded-[12px] text-s-ink-3 hover:text-s-ink"
            >
              <X size={18} strokeWidth={1.75} />
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
