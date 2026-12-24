import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Navigate, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Send } from "lucide-react";
import { LAPTOP_LOGIN_QUERY, useMediaQuery } from "../../app/useMediaQuery";
import { ApiError, authExchange, authTelegram, type DeviceStart } from "../../shared/lib/api";
import { isEmbeddedBrowser, lacksMediaDevices } from "../../shared/lib/embedded";
import { readEnv } from "../../shared/lib/env";
import { qrMatrix, qrPath } from "../../shared/lib/qr";
import { useSkyPhase } from "../../shared/lib/sky";
import { tg } from "../../shared/lib/telegram";
import { Button } from "../../shared/ui/Button";
import { Logo } from "../../shared/ui/Logo";
import { Sky } from "../../shared/ui/Sky";
import { DELETED_FLAG } from "../settings/AccountSection";
import { TG_SIGNED_OUT, useAuth } from "./AuthProvider";
import { useLoginFlow } from "./useLoginFlow";

function tokenFromHash(hash: string): string | null {
  const m = /(?:^#|&)t=([0-9a-f]{16,128})(?:&|$)/i.exec(hash);
  return m ? m[1]! : null;
}

/** Login on the landing's sky (decision of 05.12.2026): heading on the sky, a white card, the Telegram button. */
export function AuthPage() {
  const { status } = useAuth();
  const token = useMemo(() => tokenFromHash(window.location.hash), []);
  // Read in the initializer, cleared in an effect: StrictMode runs initializers twice.
  const [deleted] = useState(() => {
    try {
      return sessionStorage.getItem(DELETED_FLAG) === "1";
    } catch {
      return false;
    }
  });
  useEffect(() => {
    try {
      sessionStorage.removeItem(DELETED_FLAG);
    } catch {
      // nothing to clear
    }
  }, []);
  const phase = useSkyPhase();
  const laptop = useMediaQuery(LAPTOP_LOGIN_QUERY);
  const { t } = useTranslation();
  const telegram = tg() !== null;
  if (status === "signed_in") return <Navigate to="/" replace />;
  return (
    <div className={`relative min-h-dvh ${phase === "night" ? "night" : ""}`}>
      <Sky phase={phase} wide={laptop} />
      <main className="relative z-10 min-h-dvh mx-auto w-full max-w-[440px] flex flex-col px-5 pt-[calc(var(--safe-top)+20px)] pb-[calc(var(--safe-bottom)+20px)] lg:justify-center">
        <div className="on-sky">
          <Logo className="text-[22px]" />
          <h1 className="font-display font-extrabold text-[34px] leading-[1.08] tracking-[-0.03em] mt-6 short:text-[28px] short:mt-4">{t("auth.title")}</h1>
          {!token && !telegram && <p className="t-body opacity-85 mt-3 short:mt-2">{t(laptop ? "auth.subtitle" : "auth.subtitle_phone")}</p>}
        </div>
        {deleted && <p className="panel-card t-body text-ink p-4 mt-5" role="status">{t("settings.deleted")}</p>}
        {token ? <LinkExchange token={token} /> : telegram ? <TelegramLogin /> : <DeviceLogin laptop={laptop} />}
      </main>
    </div>
  );
}

/** F-4: `#t=<token>` from the bot is exchanged for a session. The token never leaves the fragment until then. */
function LinkExchange({ token }: { token: string }) {
  const { t } = useTranslation();
  const { signInWithSession } = useAuth();
  const navigate = useNavigate();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    history.replaceState(null, "", window.location.pathname + window.location.search); // the token must not stay in the address bar
    authExchange(token)
      .then(async ({ session }) => {
        await signInWithSession(session);
        if (alive) navigate("/", { replace: true });
      })
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [token, signInWithSession, navigate]);

  return (
    <div className="panel-card text-ink p-5 mt-6">
      {failed ? (
        <p role="alert" className="t-body">{t("auth.link_failed")}</p>
      ) : (
        <p className="t-body text-ink-2" role="status">{t("auth.exchanging")}</p>
      )}
    </div>
  );
}

/** The last sign-in this page started by itself, per tab: a session that does not hold must not loop (F-4a). */
const TG_AUTO_AT = "lefiria.tg.auto";
const TG_AUTO_PAUSE_MS = 30_000;

/** Only reads: React may call it twice (StrictMode). */
function mayAutoSignIn(): boolean {
  try {
    if (sessionStorage.getItem(TG_SIGNED_OUT) === "1") return false;
    const last = Number(sessionStorage.getItem(TG_AUTO_AT));
    return !(Number.isFinite(last) && last > 0 && Date.now() - last < TG_AUTO_PAUSE_MS);
  } catch {
    return true; // no storage: sign in; a session that does not hold then ends at the server's limit of tries
  }
}

type TgLoginState = "idle" | "busy" | "no_profile" | "blocked" | "stale" | "failed";

const TG_LOGIN_ERRORS: Record<string, TgLoginState> = {
  no_profile: "no_profile",
  blocked: "blocked",
  init_data_expired: "stale",
  invalid_init_data: "stale",
};

/** F-4a: inside Telegram there is no code: the Mini App's signed data is exchanged for a session. Who has no access
 *  yet leaves a request in the bot, as from the landing. */
function TelegramLogin() {
  const { t } = useTranslation();
  const { signInWithSession } = useAuth();
  const navigate = useNavigate();
  const [auto] = useState(mayAutoSignIn);
  const started = useRef(false); // StrictMode mounts twice in development: one sign-in all the same
  const [state, setState] = useState<TgLoginState>(auto ? "busy" : "idle");
  const bot = readEnv().botUsername;

  const signIn = useCallback(async () => {
    const app = tg();
    if (!app) return setState("failed");
    setState("busy");
    try {
      sessionStorage.removeItem(TG_SIGNED_OUT);
    } catch {
      // nothing to clear
    }
    try {
      const { session } = await authTelegram(app.initData);
      await signInWithSession(session);
      navigate("/", { replace: true });
    } catch (e) {
      setState((e instanceof ApiError && TG_LOGIN_ERRORS[e.code]) || "failed");
    }
  }, [signInWithSession, navigate]);

  useEffect(() => {
    if (!auto || started.current) return;
    started.current = true;
    try {
      sessionStorage.setItem(TG_AUTO_AT, String(Date.now()));
    } catch {
      // see mayAutoSignIn
    }
    void signIn();
  }, [auto, signIn]);

  if (state === "busy") return <p className="panel-card text-ink-2 t-body p-5 mt-6" role="status">{t("auth.exchanging")}</p>;
  if (state === "idle") {
    return (
      <Button variant="ink" className="w-full mt-6 text-[17px]" onClick={() => void signIn()}>
        {t("auth.tg_sign_in")}
      </Button>
    );
  }
  return (
    <div className="panel-card text-ink p-5 mt-6 flex flex-col gap-4">
      <p role="alert" className="t-body">{t(`auth.tg_${state}`)}</p>
      {state === "no_profile" && bot && (
        <Button
          onClick={() => {
            const app = tg();
            app?.openTelegramLink(`https://t.me/${bot}?start=demo`);
            app?.close(); // the request is written in the chat with the bot, under this window
          }}
        >
          {t("auth.tg_request")}
        </Button>
      )}
      {state === "failed" && <Button onClick={() => void signIn()}>{t("auth.tg_retry")}</Button>}
    </div>
  );
}

function EmbeddedHint() {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  return (
    <section className="panel-card text-ink p-4 mt-5" aria-label={t("auth.embedded_title")}>
      <h2 className="font-bold mb-1">{t("auth.embedded_title")}</h2>
      <p className="t-small text-ink-2 mb-3">{t("auth.embedded_text")}</p>
      <Button
        variant="light"
        onClick={() => {
          void navigator.clipboard?.writeText(window.location.origin).then(() => setCopied(true)).catch(() => {});
        }}
      >
        {copied ? t("auth.copied") : t("auth.copy")}
      </Button>
    </section>
  );
}

function CodeBlock({ start }: { start: DeviceStart }) {
  const { t } = useTranslation();
  return (
    <div className="text-center">
      <p className="t-small text-ink-3">{t("auth.code_label")}</p>
      <p
        className="font-display font-extrabold text-[64px] leading-none tracking-[0.04em] tnum mt-1.5 short:text-[52px]"
        aria-label={`${t("auth.code_label")}: ${start.match_code}`}
      >
        {start.match_code}
      </p>
    </div>
  );
}

function Steps({ code }: { code: string }) {
  const { t } = useTranslation();
  const steps = [t("auth.step_open"), t("auth.step_pick"), t("auth.step_back")];
  return (
    <ol className="flex flex-col gap-3 mt-5 short:gap-2 short:mt-4">
      {steps.map((text, i) => (
        <li key={i} className="flex gap-3 items-start t-body">
          <span
            aria-hidden
            className="flex-none grid place-items-center w-[26px] h-[26px] rounded-full bg-accent-soft text-accent-edge font-display font-extrabold text-[13px]"
          >
            {i + 1}
          </span>
          <span>
            {text}
            {i === 1 && <strong className="font-bold"> {code}</strong>}
          </span>
        </li>
      ))}
    </ol>
  );
}

function Waiting() {
  const { t } = useTranslation();
  return (
    <p className="on-sky t-small opacity-85 flex items-center justify-center gap-2 mt-4" role="status">
      <i aria-hidden className="live-halo w-2 h-2 rounded-full bg-accent" />
      {t("auth.waiting")}
    </p>
  );
}

function TelegramButton({ href }: { href: string }) {
  const { t } = useTranslation();
  return (
    <Button as="a" variant="ink" href={href} target="_blank" rel="noopener noreferrer" className="w-full mt-5 short:mt-4 text-[17px]">
      <Send aria-hidden size={20} strokeWidth={2.4} />
      {t("auth.open_telegram")}
    </Button>
  );
}

function DeviceLogin({ laptop }: { laptop: boolean }) {
  const { t } = useTranslation();
  const { signInWithSession } = useAuth();
  const navigate = useNavigate();
  const { state, retry } = useLoginFlow(async (session) => {
    await signInWithSession(session);
    navigate("/", { replace: true });
  });
  const embedded = isEmbeddedBrowser() || lacksMediaDevices();

  const start = state.phase === "waiting" ? state.start : null;
  // The QR code is for a laptop only: on a phone there is nothing to point a camera at (05.12.2026).
  const matrix = useMemo(() => (start && laptop ? qrMatrix(start.tg_link) : null), [start, laptop]);

  return (
    <>
      {embedded && <EmbeddedHint />}

      {start ? (
        <>
          <div className="panel-card text-ink p-5 mt-6 short:p-4 short:mt-4">
            <CodeBlock start={start} />
            {matrix ? (
              <div className="flex flex-col items-center gap-3 mt-5 short:mt-3">
                <svg
                  role="img"
                  aria-label={t("auth.qr_alt")}
                  viewBox={`-2 -2 ${matrix.length + 4} ${matrix.length + 4}`}
                  className="w-[200px] h-[200px] short:w-[160px] short:h-[160px] rounded-[16px] bg-white border border-line"
                  shapeRendering="crispEdges"
                >
                  <path d={qrPath(matrix)} fill="#1c1530" />
                </svg>
                <p className="t-small text-ink-2 text-center">{t("auth.scan")}</p>
              </div>
            ) : (
              <Steps code={start.match_code} />
            )}
          </div>
          <TelegramButton href={start.tg_link} />
          <Waiting />
          {!laptop && <p className="on-sky t-small opacity-80 text-center mt-auto pt-8">{t("auth.qr_note")}</p>}
        </>
      ) : state.phase === "starting" ? (
        <p className="panel-card text-ink-2 t-body p-5 mt-6" role="status">{t("scene.loading")}</p>
      ) : (
        <div role="alert" className="panel-card text-ink p-5 mt-6 flex flex-col gap-4">
          <p className="t-body">
            {state.phase === "denied" ? t("auth.denied") : state.phase === "expired" ? t("auth.expired") : t("auth.start_failed")}
          </p>
          <Button onClick={() => void retry()}>{t("auth.retry")}</Button>
        </div>
      )}
    </>
  );
}
