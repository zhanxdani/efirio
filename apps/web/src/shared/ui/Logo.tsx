import { useTranslation } from "react-i18next";

/** The wordmark as on the landing: Unbounded 800, «efir» on a tilted accent plate. */
export function Logo({ className = "" }: { className?: string }) {
  const { t } = useTranslation();
  const name = t("app.name");
  const m = /efir/i.exec(name);
  return (
    <span role="img" aria-label={name} className={`logo inline-flex items-center ${className}`}>
      {m ? (
        <>
          {name.slice(0, m.index)}
          <span className="logo-efir">{m[0]}</span>
          {name.slice(m.index + m[0].length)}
        </>
      ) : name}
    </span>
  );
}
