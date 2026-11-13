import { useEffect } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { applyAccent } from "../../shared/lib/accent";
import { supabase } from "../../shared/lib/supabase";
import { type Accent, isAccent, type Profile } from "../../types/db";
import { useAuth } from "./AuthProvider";

const COLUMNS = "id, display_name, first_name, assistant_name, accent, tone, timezone";

export function useProfile() {
  const { userId } = useAuth();
  const query = useQuery({
    queryKey: ["profile", userId],
    enabled: !!userId,
    queryFn: async (): Promise<Profile> => {
      const { data, error } = await supabase().from("profiles").select(COLUMNS).eq("id", userId!).single();
      if (error) throw error;
      return data as Profile;
    },
  });
  // The profile's colour wins over the one remembered in localStorage (SPEC §11.7).
  const accent = query.data?.accent;
  useEffect(() => {
    if (isAccent(accent)) applyAccent(accent);
  }, [accent]);
  return query;
}

/** Changes profiles.accent. The colour switches at once; a failed save rolls back to the saved one. */
export function useSetAccent() {
  const { userId } = useAuth();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (accent: Accent) => {
      const { error } = await supabase().from("profiles").update({ accent }).eq("id", userId!);
      if (error) throw error;
    },
    onMutate: (accent) => {
      const previous = qc.getQueryData<Profile>(["profile", userId]);
      applyAccent(accent);
      qc.setQueryData<Profile | undefined>(["profile", userId], (p) => (p ? { ...p, accent } : p));
      return { previous };
    },
    onError: (_e, _a, ctx) => {
      if (ctx?.previous) {
        applyAccent(ctx.previous.accent);
        qc.setQueryData(["profile", userId], ctx.previous);
      }
    },
  });
}
