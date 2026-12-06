// «Дело на 10 минут» (pocket Efi §2, variant A of the prototype): one task in the dark scene card — kicker, heading,
// why, two chips, a big «Начать» under the thumb and «другое дело». No sound when it opens: the voice starts only from
// the wave, as everywhere. «Дело сделано» and «На сегодня всё» live in the same scene.
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../../shared/ui/Button";
import { localDay } from "../ration/store";
import { useStage } from "../stage/store";
import { DoneView } from "./DoneView";
import { FoodView } from "./FoodView";
import { IdeaView } from "./IdeaView";
import { PlaceView } from "./PlaceView";
import { buildTasks, currentTask, type TaskCard } from "./pickTask";
import { RestView } from "./RestView";
import { StoryRecorder } from "./StoryRecorder";
import { usePocket } from "./store";
import { usePocketData } from "./usePocketData";

function Chip({ children }: { children: string }) {
  return (
    <span className="inline-flex items-center h-[30px] px-3 rounded-full bg-stage-2 text-[13px] font-semibold text-s-ink-2">{children}</span>
  );
}

/** The two chips of a task: about how long, and what it uses. */
function chips(card: TaskCard, t: (k: string, o?: Record<string, unknown>) => string): string[] {
  const minutes = card.params.minutes;
  return [
    t(`pocket.${card.kind}.time`, typeof minutes === "number" ? { count: minutes } : undefined),
    t(`pocket.${card.kind}.tool`),
  ];
}

function Quiet() {
  const { t } = useTranslation();
  return <p className="mt-4 text-[14px] font-medium text-s-ink-3">{t("pocket.quiet")}</p>;
}

export function TaskScene() {
  const { t } = useTranslation();
  const data = usePocketData();
  const view = useStage((s) => s.pocketView);
  const skipped = usePocket((s) => s.skipped);
  const list = buildTasks(data);
  const card = list ? currentTask(list, skipped) : null;
  const day = localDay(data.now, data.timezone);

  useEffect(() => {
    if (card && view === "card") usePocket.getState().offer(card.kind, day);
  }, [card?.kind, view, day]); // eslint-disable-line react-hooks/exhaustive-deps

  if (view === "done") return <DoneView today={data.today} day={day} />;
  if (view === "rest") return <RestView today={data.today} enough />;
  if (view === "stories") return <StoryRecorder />;
  if (view === "idea") return <IdeaView />;
  if (view === "food") return <FoodView />;
  if (view === "place") {
    return (
      <PlaceView
        onSaved={() => {
          usePocket.getState().finish("place", Date.now());
          useStage.getState().setPocketView("done");
        }}
        onClose={() => useStage.getState().setPocketView("card")}
      />
    );
  }
  if (list === null) {
    return (
      <section className="min-h-full px-[22px] pt-[26px] pb-5 flex flex-col scene-in" aria-label={t("pocket.kicker")} data-testid="task-loading">
        <p className="text-[12px] tracking-[.14em] uppercase font-bold text-accent">{t("pocket.kicker")}</p>
        <p className="mt-3 t-body text-s-ink-3">{t("pocket.loading")}</p>
        <i className="mt-4 block h-8 w-4/5 rounded-xl bg-stage-2" aria-hidden="true" />
        <i className="mt-3 block h-5 w-3/5 rounded-xl bg-stage-2" aria-hidden="true" />
      </section>
    );
  }
  if (!card) return <RestView today={data.today} enough={false} />;

  return (
    <section className="min-h-full px-[22px] pt-[26px] pb-4 flex flex-col scene-in" aria-label={t("pocket.kicker")} data-testid="scene-task">
      <p className="text-[12px] tracking-[.14em] uppercase font-bold text-accent">{t("pocket.kicker")}</p>
      <h1 className="mt-3 mb-3 text-[31px] leading-[1.14] font-bold tracking-[-.4px]">{t(card.title, card.params)}</h1>
      <p className="text-[16px] leading-[1.45] text-s-ink-2">{t(card.why, card.params)}</p>
      <div className="mt-[18px] flex flex-wrap gap-2">
        {chips(card, t).map((c) => <Chip key={c}>{c}</Chip>)}
      </div>
      <div className="mt-auto pt-6 flex flex-col">
        <Button onClick={() => useStage.getState().startTask(card)} className="w-full text-[17px]">{t("pocket.start")}</Button>
        {list.length > 1 && (
          <button
            type="button"
            onClick={() => usePocket.getState().skip(card.kind)}
            className="w-full py-3.5 text-center font-semibold text-[15px] text-s-ink-2 hover:text-s-ink"
          >
            {t("pocket.other")}
          </button>
        )}
        <Quiet />
      </div>
    </section>
  );
}
