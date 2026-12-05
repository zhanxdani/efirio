import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { useAuth } from "../auth/AuthProvider";
import { memoryFactsQuery } from "../settings/memoryQueries";
import { useChat } from "./store";

/** Fewer facts than this and the line under the scene suggests «запомни, что…» (design §2a). */
export const HINT_UNTIL_FACTS = 3;

/**
 * F-54, design §2a: true after Efi has answered in this session while the blogger has fewer than 3 facts. The facts
 * are read again after each answer (Efi may have just remembered one); a failed read keeps the usual line.
 */
export function useMemoryHint(): boolean {
  const { userId } = useAuth();
  const qc = useQueryClient();
  const turns = useChat((s) => s.turns);
  const query = memoryFactsQuery(userId);
  const facts = useQuery(query);
  const few = facts.isSuccess && facts.data.length < HINT_UNTIL_FACTS;
  useEffect(() => {
    if (turns > 0 && few) void qc.invalidateQueries({ queryKey: query.queryKey });
    // Only a new answer triggers the read; `few` is checked at that moment.
  }, [turns]);
  return turns > 0 && few;
}
