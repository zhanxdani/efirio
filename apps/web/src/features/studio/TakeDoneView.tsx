// «Дубль снят» (design §6): the take's time, each step's time with a bar, then the next script of the day or
// another take. The script is already marked «снят»; the video itself stays on the phone.
import { useTranslation } from "react-i18next";
import { Button } from "../../shared/ui/Button";
import { useContent } from "../content/store";
import { useStage } from "../stage/store";
import { mmss } from "./PrompterView";
import { pct } from "./pct";
import { nextScriptCard, useStudio } from "./store";

const capital = (s: string) => s.charAt(0).toLocaleUpperCase("ru") + s.slice(1);

export function TakeDoneView() {
  const { t } = useTranslation();
  const result = useStudio((s) => s.result);
  const script = useStudio((s) => s.script);
  const labels = useStudio((s) => s.w.labels);
  useContent((s) => s.today); // the next script follows the day's plan
  if (!result || !script) return null;
  const next = nextScriptCard(script.id);
  const longest = Math.max(1, ...result.stepMs);

  return (
    <div className="studio-card studio-card-center">
      <div className="studio-done">
        <div className="studio-segs studio-segs-flat" aria-hidden="true">
          {labels.map((_, k) => <i key={k} data-state="done" />)}
        </div>
        <p className="studio-name">{t("studio.done.efi", { title: script.title })}</p>
        <h2 className="studio-big">{t("studio.done.title", { n: result.take, time: mmss(result.totalMs) })}</h2>
        <ul className="studio-take">
          {labels.map((label, k) => {
            const ms = result.stepMs[k] ?? 0;
            return (
              <li key={k} data-testid="take-step">
                <span className="studio-take-ok" aria-hidden="true">✓</span>
                <span className="studio-take-lbl">{capital(label)}</span>
                <span className="studio-take-track" aria-hidden="true"><i data-testid="take-bar" style={{ width: pct(ms / longest) }} /></span>
                <b>{mmss(ms)}</b>
              </li>
            );
          })}
        </ul>
        {!next && <p className="studio-all">{t("studio.done.all_shot")}</p>}
        <div className="studio-acts">
          {next ? (
            <Button onClick={() => void useStudio.getState().nextScript()}>{t("studio.done.next", { title: next.title })}</Button>
          ) : (
            <Button onClick={() => useStage.getState().setScene("today")}>{t("studio.done.to_plan")}</Button>
          )}
          <Button variant="secondary" onClick={() => useStudio.getState().againTake(Date.now())}>{t("studio.done.again")}</Button>
        </div>
        <p className="studio-note">{t("studio.done.note")}</p>
      </div>
    </div>
  );
}
