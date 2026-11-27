import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { appAction } from "../../shared/lib/api";
import { PRIVACY_URL } from "../../shared/lib/links";
import { supabase } from "../../shared/lib/supabase";
import { Button } from "../../shared/ui/Button";
import { useAuth } from "../auth/AuthProvider";
import { useStage } from "../stage/store";

/** The auth page says «Аккаунт удалён» once after a deletion (the stage and its toast are gone by then). */
export const DELETED_FLAG = "lefiria:deleted";

/** Sign out, the privacy policy and deleting the account (F-52, N-8): two steps, the second says it is for good. */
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
    <div className="flex flex-col gap-3">
      <h2 className="font-semibold">{t("settings.account")}</h2>
      <a href={PRIVACY_URL} target="_blank" rel="noreferrer" className="t-body underline underline-offset-4 self-start min-h-[44px] inline-flex items-center">
        {t("settings.privacy")}
      </a>
      <Button variant="secondary" onClick={() => void signOut()} className="self-start">{t("settings.sign_out")}</Button>
      {!asking ? (
        <button type="button" onClick={() => setAsking(true)} className="self-start min-h-[44px] t-body text-s-ink-3 underline underline-offset-4" data-testid="delete-account">
          {t("settings.delete")}
        </button>
      ) : (
        <div ref={confirm} role="alertdialog" aria-label={t("settings.delete")} className="rounded-[16px] bg-stage-2 p-4 flex flex-col gap-3">
          <p className="t-body">{t("settings.delete_ask")}</p>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={() => void remove()} disabled={busy} data-testid="delete-confirm">{t("settings.delete_yes")}</Button>
            <Button variant="secondary" onClick={() => setAsking(false)} disabled={busy}>{t("settings.delete_no")}</Button>
          </div>
        </div>
      )}
    </div>
  );
}
