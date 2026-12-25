import { existsSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { PeekaMascot, type PeekaSlot } from "@/components/ui";

const slots: PeekaSlot[] = ["strip", "locked", "loading", "loading-egg", "empty"];

describe("PeekaMascot", () => {
  it("has a copied loop in public/peeka for every slot", () => {
    for (const slot of slots) expect(existsSync(new URL(`../public/peeka/${slot}.webp`, import.meta.url)), slot).toBe(true);
  });

  it("renders the animated WebP as a plain decorative img at the given size", () => {
    const html = renderToStaticMarkup(createElement(PeekaMascot, { slot: "empty", size: 68 }));
    expect(html).toContain('aria-hidden="true"');
    expect(html).toMatch(/<img src="\/peeka\/empty\.webp" alt="" width="68" height="68"/);
    // Not next/image: its optimizer would serve one still frame.
    expect(html).not.toContain("/_next/image");
  });

  it("shows the still logo instead when the OS asks for reduced motion", () => {
    const html = renderToStaticMarkup(createElement(PeekaMascot, { slot: "loading" }));
    expect(html).toContain('<source media="(prefers-reduced-motion: reduce)" srcSet="/logo.png"/>');
    expect(html).toContain('width="56"');
  });
});
