import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { Logo } from "./Logo";

afterEach(cleanup);

describe("Logo", () => {
  it("reads as the product name and puts «efir» on the accent plate, as on the landing", () => {
    render(<Logo />);
    const logo = screen.getByRole("img", { name: "Lefiria" });
    expect(logo.textContent).toBe("Lefiria");
    expect(logo.querySelector(".logo-efir")?.textContent).toBe("efir");
  });
});
