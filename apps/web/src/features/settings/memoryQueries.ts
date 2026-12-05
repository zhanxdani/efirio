import { supabase } from "../../shared/lib/supabase";

export interface Fact {
  id: number;
  text: string;
}

export interface DaySummary {
  id: number;
  day: string;
  text: string;
}

/** F-54: the blogger's facts (RLS: own rows). Shared by the settings list and the hint line under the scene. */
export function memoryFactsQuery(userId: string | null) {
  return {
    queryKey: ["memory_facts", userId] as const,
    enabled: !!userId,
    queryFn: async (): Promise<Fact[]> => {
      const { data, error } = await supabase().from("memory_facts").select("id, text").eq("user_id", userId!).order("created_at");
      if (error) throw error;
      return data as Fact[];
    },
  };
}

/** F-54a: night summaries of the last days, newest first (RLS: own rows; the server keeps 7 days). */
export function daySummariesQuery(userId: string | null) {
  return {
    queryKey: ["day_summaries", userId] as const,
    enabled: !!userId,
    queryFn: async (): Promise<DaySummary[]> => {
      const { data, error } = await supabase()
        .from("day_summaries")
        .select("id, day, text")
        .eq("user_id", userId!)
        .order("day", { ascending: false });
      if (error) throw error;
      return data as DaySummary[];
    },
  };
}
