// Deleting an account (SPEC F-52, N-8, §10.7): the bot's /delete and the settings button share it.
import type { AuthService, Store } from "./store.ts";
import type { Profile } from "./types.ts";

/** Photos of places and the auth user (the profile and its rows go by cascade), then rows keyed by the Telegram id. */
export async function deleteAccount(store: Store, auth: AuthService, profile: Pick<Profile, "id" | "telegram_id">): Promise<void> {
  await auth.deleteUser(profile.id);
  await store.forgetTelegram(profile.telegram_id);
}
