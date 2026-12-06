// The `research` scene (SPEC F-49, §11.4): the reel counter, views as bars (one bar is one reel, oldest on the left,
// height is views; strong reels stand taller and take the colour of the topic they prove, §11.7), the three topics
// below. A tap on a bar shows the account, the numbers, the caption and a link to the original; no previews.
import { useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { ExternalLink, X } from "lucide-react";
import { Button } from "../../shared/ui/Button";
import type { ResearchBar, ResearchView } from "../../types/db";
import { TopicMark } from "../content/ContentScenes";
import { useStage } from "../stage/store";
import { addCompetitor, isOpen, MAX_COMPETITORS, removeCompetitor, runResearch, useResearch, type CompetitorError } from "./store";

const COUNT_MS = 1200;

function reducedMotion(): boolean {
  return typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

/** Counts up to `n` in at most 1.2 s (none with reduced motion). */
function useCountUp(n: number, play: boolean): number {
  const [shown, setShown] = useState(play && !reducedMotion() ? 0 : n);
  useEffect(() => {
    if (!play || reducedMotion()) {
      setShown(n);
      return;
    }
    let raf = 0;
    const t0 = performance.now();
    const tick = (now: number) => {
      const p = Math.min(1, (now - t0) / COUNT_MS);
      setShown(Math.round(n * p));
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [n, play]);
  return shown;
}

const fmt = (n: number | null) => (n === null ? "—" : new Intl.NumberFormat("ru-RU").format(n));

function barClass(b: ResearchBar): string {
  if (b.topic === "a") return "bg-accent";
  if (b.topic === "b") return "bg-s-ink";
  if (b.topic === "c") return "ring-[1.5px] ring-inset ring-s-ink";
  return b.strong ? "bg-s-ink-3" : "bg-s-mute";
}

function Chart({ bars, play, selected, onPick }: { bars: ResearchBar[]; play: boolean; selected: number | null; onPick: (id: number) => void }) {
  const { t } = useTranslation();
  const max = Math.max(1, ...bars.map((b) => b.views));
  return (
    <div
      className={`flex items-end gap-[2px] h-[150px] mt-5 border-b border-stage-line cursor-pointer ${play ? "chart-play" : ""}`}
      role="img"
      aria-label={t("research.chart_label", { count: bars.length })}
      data-testid="research-chart"
      onClick={(e) => {
        const id = Number((e.target as HTMLElement).dataset.id);
        if (id) onPick(id);
      }}
    >
      {bars.map((b, k) => (
        <i
          key={b.id}
          data-id={b.id}
          data-topic={b.topic ?? undefined}
          data-strong={b.strong || undefined}
          className={`flex-1 min-w-0 rounded-t-[2px] origin-bottom ${barClass(b)} ${selected === b.id ? "outline outline-[1.5px] outline-offset-2 outline-s-ink" : ""}`}
          style={{ height: `${Math.max(3, (b.views / max) * 100)}%`, "--k": k } as CSSProperties}
        />
      ))}
    </div>
  );
}

function Detail({ bar, topics, onClose }: { bar: ResearchBar; topics: ResearchView["topics"]; onClose: () => void }) {
  const { t } = useTranslation();
  const topic = bar.topic ? topics.find((x) => x.color === bar.topic) : null;
  const date = bar.posted_at ? new Date(bar.posted_at).toLocaleDateString("ru-RU", { day: "numeric", month: "long" }) : null;
  return (
    <div className="mt-3 p-3 rounded-[12px] bg-stage-2 t-small text-s-ink-2 relative" data-testid="bar-detail" role="status">
      <button type="button" onClick={onClose} className="absolute right-1 top-1 w-9 h-9 grid place-items-center text-s-ink-3 hover:text-s-ink" aria-label={t("research.close")}>
        <X size={16} aria-hidden="true" />
      </button>
      <p className="pr-8">
        <b className="text-s-ink font-semibold">@{bar.username}</b>
        {date ? `, ${date}` : ""}. {t("research.numbers", { views: fmt(bar.views), likes: fmt(bar.likes), comments: fmt(bar.comments) })}
      </p>
      <p className="mt-1">{topic ? t("research.strong_in", { title: topic.title }) : bar.strong ? t("research.strong_plain") : t("research.plain")}</p>
      {bar.caption && <p className="mt-1 text-s-ink-3 line-clamp-2">«{bar.caption}»</p>}
      <a href={bar.url} target="_blank" rel="noopener noreferrer" className="mt-2 inline-flex items-center gap-1.5 min-h-[32px] text-s-ink underline underline-offset-2">
        {t("research.original")} <ExternalLink size={14} aria-hidden="true" />
      </a>
    </div>
  );
}

const ERR: Record<CompetitorError, string> = {
  bad_name: "research.err_bad_name",
  duplicate: "research.err_duplicate",
  too_many: "research.err_too_many",
  failed: "research.err_failed",
};

/** The list of competitors (F-44): add by @username or a link, remove with a cross; up to ten. */
export function CompetitorsForm({ dense = false }: { dense?: boolean }) {
  const { t } = useTranslation();
  const view = useResearch((s) => s.view);
  const [value, setValue] = useState("");
  const [error, setError] = useState<CompetitorError | null>(null);
  const [busy, setBusy] = useState(false);
  const list = view?.competitors ?? [];

  async function add(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    const err = await addCompetitor(value);
    setBusy(false);
    setError(err);
    if (!err) setValue("");
  }

  return (
    <div className="flex flex-col gap-3" data-testid="competitors">
      {list.length > 0 && (
        <ul className="flex flex-col">
          {list.map((c) => (
            <li key={c.username} className="flex items-center justify-between gap-3 min-h-[44px] border-b border-stage-line">
              <span className="min-w-0 truncate">
                @{c.username}
                {c.status !== "active" && <span className="t-small text-s-danger ml-2">{t(`research.status.${c.status}`)}</span>}
              </span>
              <button
                type="button"
                onClick={() => void removeCompetitor(c.username)}
                className="w-11 h-11 grid place-items-center text-s-ink-3 hover:text-s-ink shrink-0"
                aria-label={t("research.remove", { name: c.username })}
              >
                <X size={18} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {list.length < MAX_COMPETITORS ? (
        <form onSubmit={add} className="flex gap-2" aria-label={t("research.add_label")}>
          <input
            value={value}
            onChange={(e) => {
              setValue(e.target.value);
              setError(null);
            }}
            maxLength={80}
            placeholder="@username"
            className="stage-field flex-1 min-w-0"
            aria-label={t("research.add_label")}
            aria-invalid={!!error}
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
          />
          <Button type="submit" variant="secondary" disabled={busy || !value.trim()}>{t("research.add")}</Button>
        </form>
      ) : (
        <p className="t-small text-s-ink-3">{t("research.err_too_many")}</p>
      )}
      {error && <p className="t-small text-s-danger" role="alert">{t(ERR[error])}</p>}
      {!dense && <p className="t-small text-s-ink-3">{t("research.add_hint", { n: MAX_COMPETITORS })}</p>}
    </div>
  );
}

export function ResearchScene() {
  const { t } = useTranslation();
  const view = useResearch((s) => s.view);
  const [selected, setSelected] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  // The counter and the bars play once per opened scene (and again when the number changes).
  const played = useRef<number | null>(null);
  const count = view?.count ?? 0;
  const play = played.current !== count;
  useEffect(() => {
    played.current = count;
  }, [count]);
  const shown = useCountUp(count, play && count > 0);
  const bar = useMemo(() => view?.bars.find((b) => b.id === selected) ?? null, [view, selected]);

  if (!view) {
    return (
      <section className="px-5 pt-4 pb-6 flex flex-col gap-3 scene-in" aria-label={t("scene.research.title")} data-testid="scene-research">
        <h1 className="t-title">{t("scene.research.title")}</h1>
        <p className="t-body text-s-ink-2">{t("scene.loading")}</p>
      </section>
    );
  }

  const running = isOpen(view);
  const accounts = view.competitors.filter((c) => c.status === "active").length;
  const strongBars = view.bars.filter((b) => b.strong);

  async function start() {
    setBusy(true);
    try {
      await runResearch();
      useStage.getState().showToast(t("research.toast_started"));
    } catch (e) {
      const code = (e as { code?: string }).code;
      const key = code === "no_competitors" ? "research.err_none"
        : code === "running" ? "research.err_running"
        : code === "daily_limit" ? "research.err_daily"
        : "research.err_start";
      useStage.getState().showToast(t(key));
    } finally {
      setBusy(false);
    }
  }

  if (!view.run && view.bars.length === 0) {
    // Setup: no run yet. The list stays editable here, then the first run starts with one button.
    return (
      <section className="px-5 pt-4 pb-6 flex flex-col gap-4 scene-in" aria-label={t("scene.research.title")} data-testid="scene-research">
        <h1 className="t-title">{t("scene.research.title")}</h1>
        <p className="t-body text-s-ink-2">{view.competitors.length ? t("research.setup_lead") : t("research.empty_lead")}</p>
        <CompetitorsForm />
        {view.competitors.length > 0 && (
          <Button onClick={() => void start()} disabled={busy || accounts === 0} className="self-start">{t("research.run_first")}</Button>
        )}
      </section>
    );
  }

  const when = view.run?.finished_at
    ? new Date(view.run.finished_at).toLocaleString("ru-RU", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" })
    : null;

  return (
    <section className="px-5 pt-4 pb-6 flex flex-col scene-in" aria-label={t("scene.research.title")} data-testid="scene-research">
      <div className="flex items-end gap-3">
        <span className="t-display tnum" data-testid="research-count" aria-hidden="true">{shown}</span>
        <h1 className="t-title pb-1.5">{t("research.reels_title", { count })}</h1>
        <span className="sr-only">{t("research.count_label", { count })}</span>
      </div>
      <p className="t-small text-s-ink-2 mt-2">
        {t("research.summary", { accounts, strong: view.strong })}
        {when ? ` ${t("research.collected_at", { when })}` : ""}
      </p>
      {running && (
        <p className="t-small text-s-ink-2 mt-2 flex items-center gap-2" data-testid="research-running">
          <i className="w-2 h-2 rounded-full bg-accent live-dot" aria-hidden="true" />
          {t(`research.state.${view.run!.state}`)}
        </p>
      )}
      {view.run?.state === "failed" && <p className="t-small text-s-danger mt-2">{t("research.failed")}</p>}
      {view.competitors.some((c) => c.status !== "active") && (
        <p className="t-small text-s-danger mt-2">
          {t("research.unavailable", { list: view.competitors.filter((c) => c.status !== "active").map((c) => `@${c.username}`).join(", ") })}
        </p>
      )}

      {view.bars.length > 0 ? (
        <>
          <Chart bars={view.bars} play={play} selected={selected} onPick={(id) => setSelected(id === selected ? null : id)} />
          <div className="flex justify-between mt-1.5 t-small text-s-ink-3"><span>{t("research.older")}</span><span>{t("research.newer")}</span></div>
          {bar && <Detail bar={bar} topics={view.topics} onClose={() => setSelected(null)} />}
        </>
      ) : (
        <p className="t-body text-s-ink-2 mt-4">{running ? t("research.collecting_lead") : t("research.no_reels")}</p>
      )}

      {view.topics.length > 0 && (
        <ul className="flex flex-col mt-4" aria-label={t("research.topics")}>
          {view.topics.map((topic, i) => (
            <li
              key={topic.id}
              className={`grid grid-cols-[14px_minmax(0,1fr)] gap-x-[14px] py-[14px] border-b border-stage-line ${play ? "topic-in" : ""}`}
              style={{ "--i": i } as CSSProperties}
              data-testid="research-topic"
            >
              <span className="row-span-3 mt-0.5"><TopicMark color={topic.color} /></span>
              <h3 className="font-semibold text-[17px] leading-6">{topic.title}</h3>
              <p className="text-[15px] leading-[22px] text-s-ink-2">{topic.why}</p>
              <p className="t-small text-s-ink-3 mt-1">{t("research.evidence", { count: topic.evidence.length })}</p>
            </li>
          ))}
        </ul>
      )}

      {strongBars.length > 0 && (
        // The chart is a picture: the strong reels are also a list with links, for keyboards and screen readers.
        <details className="mt-3 t-small text-s-ink-2" data-testid="strong-list">
          <summary className="min-h-[44px] flex items-center cursor-pointer">{t("research.strong_list", { count: strongBars.length })}</summary>
          <ul className="flex flex-col gap-1 pb-2">
            {strongBars.map((b) => (
              <li key={b.id}>
                <a href={b.url} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">
                  @{b.username}, {t("research.views", { views: fmt(b.views) })}
                  {b.topic ? ` — «${view.topics.find((x) => x.color === b.topic)?.title ?? ""}»` : ""}
                </a>
              </li>
            ))}
          </ul>
        </details>
      )}

      <div className="flex flex-wrap gap-3 mt-4">
        <Button onClick={() => void start()} disabled={busy || running || accounts === 0}>{t("research.run")}</Button>
        {view.topics.length > 0 && (
          <Button variant="secondary" onClick={() => useStage.getState().setScene("scripts")}>{t("research.open_scripts")}</Button>
        )}
        <Button variant="secondary" onClick={() => useStage.getState().openSettings("competitors")}>{t("research.edit_list")}</Button>
      </div>
    </section>
  );
}
