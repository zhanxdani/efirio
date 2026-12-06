import { useEffect } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { applyAccent } from "../../shared/lib/accent";
import { supabase } from "../../shared/lib/supabase";
import { type Accent, isAccent, type Profile } from "../../types/db";
import { useAuth } from "./AuthProvider";

/** profiles.assistant_name and display_name: 1–40 characters (migration 0019 checks the same on the server). */
export const NAME_MAX = 40;

export type Tone = Profile["tone"];

/** The profile fields the settings page changes in one place. */
export interface ProfilePatch {
  assistant_name?: string;
  display_name?: string | null;
  voice_key?: string;
  tone?: Tone;
}

const COLUMNS = "id, display_name, first_name, assistant_name, accent, tone, timezone, voice_key, walkie_mode, niche, blog_tone, ig_username, digest_time";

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

/** profiles.walkie_mode (F-19): the walkie-talkie switch in the settings. */
export function useSetWalkie() {
  const { userId } = useAuth();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (walkie_mode: boolean) => {
      const { error } = await supabase().from("profiles").update({ walkie_mode }).eq("id", userId!);
      if (error) throw error;
    },
    onMutate: (walkie_mode) => {
      const previous = qc.getQueryData<Profile>(["profile", userId]);
      qc.setQueryData<Profile | undefined>(["profile", userId], (p) => (p ? { ...p, walkie_mode } : p));
      return { previous };
    },
    onError: (_e, _v, ctx) => {
      if (ctx?.previous) qc.setQueryData(["profile", userId], ctx.previous);
    },
  });
}

/** The assistant's name, how Efi calls the blogger, the voice and the character (pocket Efi §16). The page shows the
 *  new value at once; a failed save puts the saved one back and the caller says so. */
export function useSetProfileField() {
  const { userId } = useAuth();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (patch: ProfilePatch) => {
      const { error } = await supabase().from("profiles").update(patch).eq("id", userId!);
      if (error) throw error;
    },
    onMutate: (patch) => {
      const previous = qc.getQueryData<Profile>(["profile", userId]);
      qc.setQueryData<Profile | undefined>(["profile", userId], (p) => (p ? { ...p, ...patch } : p));
      return { previous };
    },
    onError: (_e, _v, ctx) => {
      if (ctx?.previous) qc.setQueryData(["profile", userId], ctx.previous);
    },
  });
}
