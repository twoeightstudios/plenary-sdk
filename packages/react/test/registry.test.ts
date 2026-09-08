import { describe, it, expect } from "vitest";
import { Registry, registry, getManifest } from "../src/index.js";

describe("registry", () => {
  it("seeds the built-ins", () => {
    for (const key of ["box", "section", "text", "image", "video"]) {
      expect(registry.get(key)).toBeDefined();
    }
  });

  it("returns undefined for an unknown key", () => {
    expect(registry.get("does-not-exist")).toBeUndefined();
  });

  it("registers a custom component and lists it in the manifest", () => {
    const local = new Registry();
    const Hero = () => null;
    local.register(Hero, {
      key: "hero",
      label: "Hero Carousel",
      category: "Marketing",
      props: [{ key: "title", type: "text" }],
    });

    expect(local.get("hero")?.component).toBe(Hero);
    const hero = local.manifest().find((m) => m.name === "hero");
    expect(hero).toMatchObject({
      name: "hero",
      label: "Hero Carousel",
      category: "Marketing",
      props: [{ key: "title", type: "text" }],
      slots: [],
    });
  });

  it("carries select-typed props and visibleWhen through the manifest", () => {
    const local = new Registry();
    local.register(() => null, {
      key: "probe",
      label: "Probe",
      props: [
        { key: "onSuccess", type: "select" },
        { key: "redirectUrl", type: "url", visibleWhen: { prop: "onSuccess", equals: "redirect" } },
      ],
    });

    const probe = local.manifest().find((m) => m.name === "probe");
    expect(probe?.props).toEqual([
      { key: "onSuccess", type: "select" },
      { key: "redirectUrl", type: "url", visibleWhen: { prop: "onSuccess", equals: "redirect" } },
    ]);
  });

  it("normalizes built-ins with name=key and array props/slots", () => {
    const box = getManifest().find((m) => m.name === "box");
    expect(box?.label).toBe("Box");
    expect(Array.isArray(box?.props)).toBe(true);
    expect(box?.slots).toEqual([{ name: "children", label: "Content" }]);

    const section = getManifest().find((m) => m.name === "section");
    expect(section?.slots).toEqual([]); // dynamic column slots, not declared
  });
});
