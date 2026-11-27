import { useEffect, useMemo, useState } from "react";
import { Navigate, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { authExchange } from "../../shared/lib/api";
import { isEmbeddedBrowser, lacksMediaDevices } from "../../shared/lib/embedded";
import { qrMatrix, qrPath } from "../../shared/lib/qr";
import { Button } from "../../shared/ui/Button";
import { DELETED_FLAG } from "../settings/AccountSection";
import { useAuth } from "./AuthProvider";
import { useLoginFlow } from "./useLoginFlow";

function tokenFromHash(hash: string): string | null {
  const m = /(?:^#|&)t=([0-9a-f]{16,128})(?:&|$)/i.exec(hash);
  return m ? m[1]! : null;
}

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
  const { t } = useTranslation();
  if (status === "signed_in") return <Navigate to="/" replace />;
  return (
    <main className="min-h-full bg-page flex items-center justify-center p-4">
      <div className="w-full max-w-[420px] rounded-[28px] bg-stage text-s-ink p-6 on-stage">
        <p className="font-display font-semibold text-[20px] tracking-[-0.02em] mb-6">{t("app.name")}</p>
        {deleted && <p className="t-body mb-4" role="status">{t("settings.deleted")}</p>}
        {token ? <LinkExchange token={token} /> : <DeviceLogin />}
      </div>
    </main>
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

  return failed ? (
    <div role="alert">
      <h1 className="t-title mb-2">{t("auth.title")}</h1>
      <p className="t-body text-s-ink-2">{t("auth.link_failed")}</p>
    </div>
  ) : (
    <p className="t-body text-s-ink-2" role="status">{t("auth.exchanging")}</p>
  );
}

function EmbeddedHint() {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  return (
    <section className="rounded-[16px] bg-stage-2 p-4 mb-5" aria-label={t("auth.embedded_title")}>
      <h2 className="font-semibold mb-1">{t("auth.embedded_title")}</h2>
      <p className="t-small text-s-ink-2 mb-3">{t("auth.embedded_text")}</p>
      <Button
        variant="secondary"
        onClick={() => {
          void navigator.clipboard?.writeText(window.location.origin).then(() => setCopied(true)).catch(() => {});
        }}
      >
        {copied ? t("auth.copied") : t("auth.copy")}
      </Button>
    </section>
  );
}

function DeviceLogin() {
  const { t } = useTranslation();
  const { signInWithSession } = useAuth();
  const navigate = useNavigate();
  const { state, retry } = useLoginFlow(async (session) => {
    await signInWithSession(session);
    navigate("/", { replace: true });
  });
  const embedded = isEmbeddedBrowser() || lacksMediaDevices();

  const start = state.phase === "waiting" ? state.start : null;
  const matrix = useMemo(() => (start ? qrMatrix(start.tg_link) : null), [start]);

  return (
    <>
      <h1 className="t-title mb-1">{t("auth.title")}</h1>
      <p className="t-body text-s-ink-2 mb-5">{t("auth.subtitle")}</p>
      {embedded && <EmbeddedHint />}

      {start && matrix ? (
        <div className="flex flex-col items-center gap-5">
          <div className="text-center">
            <p className="t-small text-s-ink-3 mb-1">{t("auth.code_label")}</p>
            <p className="t-display tnum" aria-label={`${t("auth.code_label")}: ${start.match_code}`}>{start.match_code}</p>
          </div>
          <svg
            role="img"
            aria-label={t("auth.qr_alt")}
            viewBox={`-2 -2 ${matrix.length + 4} ${matrix.length + 4}`}
            className="w-[200px] h-[200px] rounded-[16px] bg-white"
            shapeRendering="crispEdges"
          >
            <path d={qrPath(matrix)} fill="#111111" />
          </svg>
          <p className="t-small text-s-ink-3 text-center">{t("auth.scan")}</p>
          <Button as="a" href={start.tg_link} target="_blank" rel="noopener noreferrer" className="w-full">
            {t("auth.open_telegram")}
          </Button>
          <p className="t-small text-s-ink-3" role="status">{t("auth.waiting")}</p>
        </div>
      ) : state.phase === "starting" ? (
        <p className="t-body text-s-ink-2" role="status">{t("scene.loading")}</p>
      ) : (
        <div role="alert" className="flex flex-col gap-4">
          <p className="t-body">
            {state.phase === "denied" ? t("auth.denied") : state.phase === "expired" ? t("auth.expired") : t("auth.start_failed")}
          </p>
          <Button onClick={() => void retry()}>{t("auth.retry")}</Button>
        </div>
      )}
    </>
  );
}
