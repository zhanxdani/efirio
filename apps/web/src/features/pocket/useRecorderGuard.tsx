// «Не потерять видео» (pocket Efi §4): while the last take is not given away by «Поделиться» or a download, leaving
// asks first. «Сохранить» saves and then goes on with what was asked; «Выйти» goes on without the video.
import { useCallback, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { setClosingConfirmation } from "../../shared/lib/telegram";
import { Button } from "../../shared/ui/Button";

export function useRecorderGuard(dirty: boolean, save: () => Promise<boolean>): { confirm: (next: () => void) => void; dialog: ReactNode } {
  const { t } = useTranslation();
  const [pending, setPending] = useState<{ next: () => void } | null>(null);
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  // Inside Telegram the window can be closed past our dialog: Telegram asks «точно закрыть?» itself (F-4c).
  useEffect(() => {
    setClosingConfirmation(dirty);
    return () => setClosingConfirmation(false);
  }, [dirty]);

  const confirm = useCallback((next: () => void) => {
    if (dirtyRef.current) setPending({ next });
    else next();
  }, []);

  const dialog = pending ? (
    <div className="rec-dialog-back">
      <div className="rec-dialog" role="alertdialog" aria-modal="true" aria-labelledby="rec-unsaved">
        <p id="rec-unsaved" className="t-body font-semibold">{t("recorder.unsaved")}</p>
        <div className="flex gap-2 mt-4">
          <Button
            className="flex-1"
            onClick={() => {
              setPending(null);
              void save().then((ok) => {
                if (ok) pending.next();
              });
            }}
          >
            {t("recorder.unsaved_save")}
          </Button>
          <Button
            variant="secondary"
            className="flex-1"
            onClick={() => {
              setPending(null);
              pending.next();
            }}
          >
            {t("recorder.unsaved_leave")}
          </Button>
        </div>
      </div>
    </div>
  ) : null;

  return { confirm, dialog };
}
