// «Место» (pocket Efi §7, prototype screen 11): the rear viewfinder; a second after the camera is on one frame (not
// mirrored) goes to place_check, and Efi's look comes back as a phrase, a name and up to two marks on the video. The
// sheet: the phrase, the name (Efi's, can be changed), «Ещё место» (a new frame and look) and «Запомнить» — the existing
// location_save with the same frame. The frame is kept nowhere else.
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ApiError, photoAction } from "../../shared/lib/api";
import { supabase } from "../../shared/lib/supabase";
import { Button } from "../../shared/ui/Button";
import type { PlaceCheck } from "../../types/db";
import { captureFrame, useCamera } from "../camera/camera";
import { saveLocation } from "../content/store";
import { useStage } from "../stage/store";
import { RearViewfinder, type RearPin } from "./RearViewfinder";

/** The camera settles (exposure, focus) before the frame is taken. */
export const PLACE_SETTLE_MS = 1000;

type Look = { kind: "checking" } | { kind: "ready"; summary: string } | { kind: "limited" } | { kind: "failed" };

export function PlaceView({ onSaved, onClose }: { onSaved(name: string): void; onClose(): void }) {
  const { t } = useTranslation();
  const cameraOn = useCamera((s) => s.on && s.facing === "environment");
  const [look, setLook] = useState<Look>({ kind: "checking" });
  const [pins, setPins] = useState<RearPin[]>([]);
  const [name, setName] = useState("");
  const [frame, setFrame] = useState<Blob | null>(null);
  const [saving, setSaving] = useState(false);
  const seq = useRef(0);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      seq.current++; // a look still on its way changes nothing
    };
  }, []);

  const check = async () => {
    const my = ++seq.current;
    const current = () => alive.current && my === seq.current;
    setLook({ kind: "checking" });
    setPins([]);
    const shot = await captureFrame();
    if (!current()) return;
    if (!shot) return setLook({ kind: "failed" });
    setFrame(shot);
    try {
      const { data } = await supabase().auth.getSession();
      const r = await photoAction<PlaceCheck>("place_check", shot, data.session?.access_token ?? null);
      if (!current()) return;
      setLook({ kind: "ready", summary: r.summary });
      if (r.name.trim()) setName(r.name.trim());
      setPins(r.marks.map((m) => ({ cell: m.cell, label: m.note })));
    } catch (e) {
      if (!current()) return;
      setLook({ kind: e instanceof ApiError && e.code === "rate_limited" ? "limited" : "failed" });
    }
  };

  useEffect(() => {
    if (!cameraOn) return;
    const id = setTimeout(() => void check(), PLACE_SETTLE_MS);
    return () => clearTimeout(id);
  }, [cameraOn]); // eslint-disable-line react-hooks/exhaustive-deps -- once the back camera is on

  const save = async () => {
    const n = name.trim();
    if (!frame || !n || saving) return;
    setSaving(true);
    try {
      await saveLocation(n, frame);
      if (alive.current) onSaved(n);
    } catch {
      useStage.getState().showToast(t("content.location_failed"));
    } finally {
      if (alive.current) setSaving(false);
    }
  };

  const line = look.kind === "ready" ? look.summary
    : look.kind === "limited" ? t("place_screen.limited")
    : look.kind === "failed" ? t("place_screen.failed")
    : t("place_screen.looking");

  return (
    <RearViewfinder onClose={onClose} pins={pins}>
      {(cameraOn || frame) && (
        <div className="rear-sheet" data-testid="place-sheet">
          <div className="rear-grab" aria-hidden="true" />
          <p className={`rear-say ${look.kind === "checking" ? "text-ink-3" : ""}`} role="status">{line}</p>
          <label className="rear-field">
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={60}
              aria-label={t("place_screen.name")}
              className="flex-1 min-w-0 bg-transparent outline-none"
            />
            <small>{t("place_screen.name_hint")}</small>
          </label>
          <div className="flex gap-2.5">
            <Button variant="light" className="flex-1" disabled={look.kind === "checking"} onClick={() => void check()}>
              {t("place_screen.more")}
            </Button>
            <Button className="flex-1" disabled={!frame || !name.trim() || saving} onClick={() => void save()}>
              {t("place_screen.save")}
            </Button>
          </div>
        </div>
      )}
    </RearViewfinder>
  );
}
