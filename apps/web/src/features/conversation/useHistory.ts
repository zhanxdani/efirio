import { useEffect } from "react";
import { supabase } from "../../shared/lib/supabase";
import type { MessageRow } from "../../types/db";
import { useAuth } from "../auth/AuthProvider";
import { MAX_BUBBLES, useChat } from "./store";

/** The last 50 messages of the user (F-12), read under RLS. */
export function useHistory() {
  const { userId } = useAuth();
  useEffect(() => {
    if (!userId) return;
    let alive = true;
    void supabase()
      .from("messages")
      .select("id, role, text, created_at")
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(MAX_BUBBLES)
      .then(({ data }) => {
        if (!alive || !data) return;
        const rows = (data as MessageRow[]).reverse();
        useChat.getState().setHistory(rows.map((m) => ({ id: `db-${m.id}`, role: m.role, text: m.text })));
      });
    return () => {
      alive = false;
    };
  }, [userId]);
}
