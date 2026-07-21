// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, act, cleanup, fireEvent, screen } from "@testing-library/react";
import type { PlenaryDocument } from "@plenary/core";
import { PROTOCOL_VERSION } from "@plenary/core";
import { PlenaryBridge } from "../src/bridge.js";

const CONSOLE = "http://console.test";

let postSpy: ReturnType<typeof vi.fn>;
let realParent: PropertyDescriptor | undefined;

/** Make the window look framed and capture messages posted to the parent. */
function frame() {
  postSpy = vi.fn();
  Object.defineProperty(window, "parent", {
    value: { postMessage: postSpy },
    configurable: true,
    writable: true,
  });
}

/** Deliver a protocol message from a given origin. */
function deliver(type: string, payload: unknown, origin = CONSOLE) {
  act(() => {
    window.dispatchEvent(
      new MessageEvent("message", { data: { plenary: true, v: PROTOCOL_VERSION, type, payload }, origin }),
    );
  });
}

type PostedCall = [{ plenary: boolean; v: number; type: string; payload: any }, string];

function sentTypes(): string[] {
  return postSpy.mock.calls.map((c) => c[0].type);
}
function lastOf(type: string): PostedCall {
  const calls = postSpy.mock.calls.filter((c) => c[0].type === type);
  const last = calls[calls.length - 1];
  if (!last) throw new Error(`no ${type} message was posted`);
  return last as PostedCall;
}

const draftDoc: PlenaryDocument = {
  version: 1,
  root: [{ id: "t1", component: "text", props: { content: "Hello Draft", as: "h2" } }],
};

beforeEach(() => {
  realParent = Object.getOwnPropertyDescriptor(window, "parent");
});
afterEach(() => {
  cleanup();
  if (realParent) Object.defineProperty(window, "parent", realParent);
});

describe("PlenaryBridge — handshake & security", () => {
  it("renders children (inert) when not framed", () => {
    render(<PlenaryBridge region="body" editorOrigins={[CONSOLE]}>normal page</PlenaryBridge>);
    expect(screen.getByText("normal page")).toBeTruthy();
  });

  it("posts hello to each allowed origin on mount", () => {
    frame();
    act(() => {
      render(<PlenaryBridge region="body" editorOrigins={[CONSOLE]} sdkVersion="1.2.3">page</PlenaryBridge>);
    });
    const hello = lastOf("hello");
    expect(hello[0]).toMatchObject({
      plenary: true,
      v: PROTOCOL_VERSION,
      type: "hello",
      payload: { protocolVersion: PROTOCOL_VERSION, sdkVersion: "1.2.3" },
    });
    expect(hello[1]).toBe(CONSOLE); // targetOrigin, not "*"
  });

  it("ignores messages from a disallowed origin", () => {
    frame();
    act(() => {
      render(<PlenaryBridge region="body" editorOrigins={[CONSOLE]}>page</PlenaryBridge>);
    });
    deliver("render", { data: { body: draftDoc }, locale: "en" }, "http://evil.test");
    expect(screen.getByText("page")).toBeTruthy(); // still inert
    expect(sentTypes()).not.toContain("manifest");
  });

  it("ignores non-plenary messages from an allowed origin", () => {
    frame();
    act(() => {
      render(<PlenaryBridge region="body" editorOrigins={[CONSOLE]}>page</PlenaryBridge>);
    });
    act(() => {
      window.dispatchEvent(new MessageEvent("message", { data: { type: "render" }, origin: CONSOLE }));
    });
    expect(screen.getByText("page")).toBeTruthy();
  });
});

describe("PlenaryBridge — protocol", () => {
  beforeEach(() => {
    frame();
    act(() => {
      render(<PlenaryBridge region="body" editorOrigins={[CONSOLE]}>page</PlenaryBridge>);
    });
  });

  it("announces the manifest on init and includes the built-ins", () => {
    deliver("init", { entryId: "e1", modelKey: "page", editorOrigin: CONSOLE });
    const manifest = lastOf("manifest");
    expect(manifest[1]).toBe(CONSOLE);
    const names = manifest[0].payload.components.map((c: { name: string }) => c.name);
    expect(names).toEqual(expect.arrayContaining(["box", "section", "text", "image"]));
  });

  it("renders the draft dom on render, taking over from the page", () => {
    deliver("render", { data: { body: draftDoc }, locale: "en" });
    expect(screen.queryByText("page")).toBeNull();
    expect(screen.getByRole("heading", { name: "Hello Draft" })).toBeTruthy();
  });

  it("posts select with the clicked node id", () => {
    deliver("render", { data: { body: draftDoc }, locale: "en" });
    fireEvent.click(screen.getByRole("heading", { name: "Hello Draft" }));
    const select = lastOf("select");
    expect(select[0].payload).toEqual({ nodeId: "t1" });
    expect(select[1]).toBe(CONSOLE);
  });

  it("re-renders live on patch", () => {
    deliver("render", { data: { body: draftDoc }, locale: "en" });
    deliver("patch", { nodeId: "t1", props: { content: "Patched" } });
    expect(screen.getByRole("heading", { name: "Patched" })).toBeTruthy();
    expect(screen.queryByText("Hello Draft")).toBeNull();
  });

  it("reports hover with a node id and null on out", () => {
    deliver("render", { data: { body: draftDoc }, locale: "en" });
    fireEvent.mouseOver(screen.getByRole("heading", { name: "Hello Draft" }));
    expect(lastOf("hover")[0].payload).toEqual({ nodeId: "t1" });
    fireEvent.mouseOut(screen.getByRole("heading", { name: "Hello Draft" }));
    expect(lastOf("hover")[0].payload).toEqual({ nodeId: null });
  });
});
