import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { VoiceWave } from "./VoiceWave";
import { AccentPicker } from "../settings/AccentPicker";
import { SceneView } from "./scenes/SceneView";
import { useStage } from "./store";

afterEach(cleanup);

describe("VoiceWave", () => {
  it("every state has a spoken word", () => {
    const words: Record<string, string> = {
      idle: "нажми и говори", listening: "слушаю", thinking: "думаю", speaking: "говорю",
      paused: "пауза", shoot: "молчу, идёт съёмка", limit: "лимит до завтра", error: "нет связи",
    };
    for (const [state, word] of Object.entries(words)) {
      render(<VoiceWave state={state as never} onPress={() => {}} />);
      expect(screen.getByRole("button", { name: new RegExp(word) })).toBeTruthy();
      cleanup();
    }
  });
});

describe("AccentPicker", () => {
  it("is a radio group of six named colours", () => {
    let picked = "";
    render(<AccentPicker value="lime" onChange={(a) => (picked = a)} />);
    const radios = screen.getAllByRole("radio");
    expect(radios.map((r) => r.getAttribute("aria-label"))).toEqual(["лайм", "кобальт", "фиолет", "изумруд", "фуксия", "пудра"]);
    expect(screen.getByRole("radio", { name: "лайм" }).getAttribute("aria-checked")).toBe("true");
    fireEvent.click(screen.getByRole("radio", { name: "пудра" }));
    expect(picked).toBe("powder");
  });
});

describe("SceneView", () => {
  beforeEach(() => useStage.setState({ scene: "today", pause: null }));

  it("shows the empty state of the current scene", () => {
    render(<SceneView />);
    expect(screen.getByRole("heading", { name: "Сегодня" })).toBeTruthy();
    expect(screen.getByText(/подготовлю темы/)).toBeTruthy();
  });

  it("the ration scene carries the medical disclaimer", () => {
    useStage.setState({ scene: "ration" });
    render(<SceneView />);
    expect(screen.getByText("Заполни профиль рациона.")).toBeTruthy();
    expect(screen.getByText("Это не медицинская рекомендация.")).toBeTruthy();
  });

  it("cap_reached shows «Перерыв до 1 декабря» instead of the scene", () => {
    useStage.setState({ scene: "ration", pause: { kind: "cap", until: "2026-12-01" } });
    render(<SceneView />);
    expect(screen.getByRole("heading", { name: "Перерыв до 1\u00a0декабря" })).toBeTruthy(); // no break between day and month
    expect(screen.queryByText("Заполни профиль рациона.")).toBeNull();
  });
});
