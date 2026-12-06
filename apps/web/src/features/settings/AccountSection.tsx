import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Lock, LogOut, Trash2 } from "lucide-react";
import { appAction } from "../../shared/lib/api";
import { PRIVACY_URL } from "../../shared/lib/links";
import { supabase } from "../../shared/lib/supabase";
import { Button } from "../../shared/ui/Button";
import { useAuth } from "../auth/AuthProvider";
import { useStage } from "../stage/store";
import { ActionRow } from "./rows";

/** The auth page says «Аккаунт удалён» once after a deletion (the stage and its toast are gone by then). */
export const DELETED_FLAG = "lefiria:deleted";

/** The account rows of the settings page: the privacy policy, sign out and deleting the account (F-52, N-8): two
 *  steps, the second says it is for good. */
export function AccountSection() {
  const { t } = useTranslation();
  const { signOut } = useAuth();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const confirm = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (asking) confirm.current?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [asking]);

  async function remove() {
    setBusy(true);
    try {
      const { data } = await supabase().auth.getSession();
      const token = data.session?.access_token;
      if (!token) throw new Error("no session");
      await appAction<{ deleted: boolean }>("account_delete", { confirm: true }, token);
      try {
        sessionStorage.setItem(DELETED_FLAG, "1");
      } catch {
        // private mode: the auth page simply shows no notice
      }
      await signOut();
    } catch {
      useStage.getState().showToast(t("settings.delete_failed"));
      setBusy(false);
    }
  }

  return (
    <>
      <ActionRow icon={Lock} title={t("settings_page.row.privacy")} href={PRIVACY_URL} />
      <ActionRow icon={LogOut} title={t("settings_page.row.sign_out")} onClick={() => void signOut()} />
      <ActionRow icon={Trash2} title={t("settings_page.row.delete")} onClick={() => setAsking(true)} danger testId="delete-account" />
      {asking && (
        <div ref={confirm} role="alertdialog" aria-label={t("settings.delete")} className="m-2 rounded-[16px] bg-stage p-4 flex flex-col gap-3">
          <p className="t-body">{t("settings.delete_ask")}</p>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={() => void remove()} disabled={busy} data-testid="delete-confirm">{t("settings.delete_yes")}</Button>
            <Button variant="secondary" onClick={() => setAsking(false)} disabled={busy}>{t("settings.delete_no")}</Button>
          </div>
        </div>
      )}
    </>
  );
}
