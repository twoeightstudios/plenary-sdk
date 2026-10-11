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
  root: [
    { id: "t1", component: "text", props: { content: "Hello Draft", as: "h2" } },
    { id: "t2", component: "text", props: { content: "Second Block", as: "h2" } },
  ],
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

  it("with a wildcard pattern, posts hello to '*' and accepts a matching origin", () => {
    frame();
    act(() => {
      render(
        <PlenaryBridge region="body" editorOrigins={["https://cms.plenary.test", "http://localhost:*"]}>
          page
        </PlenaryBridge>,
      );
    });
    // Exact origins are addressed directly; the wildcard adds one "*" announce.
    const helloTargets = postSpy.mock.calls
      .filter(([msg]) => (msg as { type?: string }).type === "hello")
      .map(([, target]) => target);
    expect(helloTargets).toContain("https://cms.plenary.test");
    expect(helloTargets).toContain("*");

    // An init from an origin matching the wildcard activates the bridge...
    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          data: { plenary: true, v: PROTOCOL_VERSION, type: "init", payload: {} },
          origin: "http://localhost:5173",
        }),
      );
    });
    // ...and the manifest reply targets that concrete origin, never "*".
    const manifest = lastOf("manifest");
    expect(manifest[1]).toBe("http://localhost:5173");
  });

  it("with a wildcard pattern, still ignores non-matching origins", () => {
    frame();
    act(() => {
      render(
        <PlenaryBridge region="body" editorOrigins={["http://localhost:*"]}>
          page
        </PlenaryBridge>,
      );
    });
    deliver("render", { data: { body: draftDoc }, locale: "en" }, "http://localhost.evil.test");
    expect(screen.getByText("page")).toBeTruthy(); // still inert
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

  it("forwards Ctrl+wheel as a zoom gesture once connected, not before", () => {
    // Before init: the gesture belongs to the page, not the console.
    act(() => {
      document.dispatchEvent(new WheelEvent("wheel", { deltaY: -100, ctrlKey: true, cancelable: true }));
    });
    expect(sentTypes()).not.toContain("wheel");

    deliver("init", { entryId: "e1", modelKey: "page", editorOrigin: CONSOLE });
    act(() => {
      document.dispatchEvent(
        new WheelEvent("wheel", { deltaY: -100, ctrlKey: true, clientX: 40, clientY: 60, cancelable: true }),
      );
    });
    const wheel = lastOf("wheel");
    expect(wheel[0].payload).toEqual({ deltaY: -100, x: 40, y: 60 });
    expect(wheel[1]).toBe(CONSOLE);

    // A plain wheel (no modifier) is the page's own scroll — never forwarded.
    act(() => {
      document.dispatchEvent(new WheelEvent("wheel", { deltaY: 50, cancelable: true }));
    });
    expect(sentTypes().filter((t) => t === "wheel")).toHaveLength(1);
  });

  it("forwards middle-button drags as pan steps", () => {
    deliver("init", { entryId: "e1", modelKey: "page", editorOrigin: CONSOLE });
    act(() => {
      document.dispatchEvent(new MouseEvent("pointerdown", { button: 1, clientX: 100, clientY: 100 }));
      document.dispatchEvent(
        new MouseEvent("pointermove", { buttons: 4, clientX: 112, clientY: 92 }),
      );
    });
    const pan = lastOf("pan");
    expect(pan[0].payload).toEqual({ dx: 12, dy: -8 });

    // After release, moves stop panning.
    act(() => {
      document.dispatchEvent(new MouseEvent("pointerup", { button: 1 }));
      document.dispatchEvent(new MouseEvent("pointermove", { buttons: 0, clientX: 150, clientY: 90 }));
    });
    expect(sentTypes().filter((t) => t === "pan")).toHaveLength(1);
  });

  it("forwards editor shortcuts once connected, preventing their default", () => {
    // Before init: keys belong to the page.
    act(() => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, cancelable: true }));
    });
    expect(sentTypes()).not.toContain("key");

    deliver("init", { entryId: "e1", modelKey: "page", editorOrigin: CONSOLE });
    const undo = new KeyboardEvent("keydown", { key: "z", ctrlKey: true, cancelable: true });
    act(() => {
      document.dispatchEvent(undo);
    });
    const key = lastOf("key");
    expect(key[0].payload).toEqual({ key: "z", ctrlKey: true, metaKey: false, shiftKey: false });
    expect(key[1]).toBe(CONSOLE);
    expect(undo.defaultPrevented).toBe(true); // the frame's native undo must not run

    // Delete without a modifier is also an editor shortcut (remove block).
    act(() => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", cancelable: true }));
    });
    expect(lastOf("key")[0].payload.key).toBe("Delete");

    // A plain letter is the page's own — never forwarded.
    act(() => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "a", cancelable: true }));
    });
    expect(sentTypes().filter((t) => t === "key")).toHaveLength(2);
  });

  it("forwards copy/cut/paste, but leaves copy to the page while text is selected", () => {
    deliver("init", { entryId: "e1", modelKey: "page", editorOrigin: CONSOLE });
    act(() => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "v", ctrlKey: true, shiftKey: true, cancelable: true }));
    });
    expect(lastOf("key")[0].payload).toEqual({ key: "v", ctrlKey: true, metaKey: false, shiftKey: true });

    // Select some page text: Ctrl+C now belongs to the page's native copy.
    const p = document.createElement("p");
    p.textContent = "copy me";
    document.body.appendChild(p);
    const range = document.createRange();
    range.selectNodeContents(p);
    window.getSelection()!.addRange(range);
    const copy = new KeyboardEvent("keydown", { key: "c", ctrlKey: true, cancelable: true });
    act(() => {
      document.dispatchEvent(copy);
    });
    expect(sentTypes().filter((t) => t === "key")).toHaveLength(1);
    expect(copy.defaultPrevented).toBe(false);

    // Selection cleared: Ctrl+C is the editor's copy-block again.
    window.getSelection()!.removeAllRanges();
    act(() => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "c", ctrlKey: true, cancelable: true }));
    });
    expect(lastOf("key")[0].payload.key).toBe("c");
    p.remove();
  });

  it("does not forward shortcuts typed into an editable element", () => {
    deliver("init", { entryId: "e1", modelKey: "page", editorOrigin: CONSOLE });
    const input = document.createElement("input");
    document.body.appendChild(input);
    act(() => {
      input.dispatchEvent(
        new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true, cancelable: true }),
      );
    });
    expect(sentTypes()).not.toContain("key");
    input.remove();
  });

  it("reports the page's content height on init", () => {
    deliver("init", { entryId: "e1", modelKey: "page", editorOrigin: CONSOLE });
    const size = lastOf("size");
    expect(size[1]).toBe(CONSOLE);
    expect(size[0].payload.height).toBeGreaterThanOrEqual(0);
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

  it("double-click starts an inline text edit; blur commits it as an edit message", () => {
    deliver("render", { data: { body: draftDoc }, locale: "en" });
    let heading = screen.getByRole("heading", { name: "Hello Draft" });
    fireEvent.doubleClick(heading);
    expect(heading.getAttribute("contenteditable")).toBeTruthy();

    // Blur with nothing changed: the session ends without a message.
    fireEvent.blur(heading);
    expect(sentTypes()).not.toContain("edit");
    expect(screen.getByRole("heading", { name: "Hello Draft" }).getAttribute("contenteditable")).toBeNull();

    heading = screen.getByRole("heading", { name: "Hello Draft" });
    fireEvent.doubleClick(heading);
    heading.textContent = "Rewritten";
    fireEvent.blur(heading);
    expect(lastOf("edit")[0].payload).toEqual({ nodeId: "t1", props: { content: "Rewritten" } });
    // The frame applied the edit locally: the remounted node shows the new text.
    const after = screen.getByRole("heading", { name: "Rewritten" });
    expect(after.getAttribute("contenteditable")).toBeNull();
  });

  it("Enter commits an inline edit; Escape cancels and restores the document's text", () => {
    deliver("render", { data: { body: draftDoc }, locale: "en" });
    let heading = screen.getByRole("heading", { name: "Hello Draft" });
    fireEvent.doubleClick(heading);
    heading.textContent = "Committed";
    fireEvent.keyDown(heading, { key: "Enter" });
    expect(lastOf("edit")[0].payload).toEqual({ nodeId: "t1", props: { content: "Committed" } });

    heading = screen.getByRole("heading", { name: "Committed" });
    fireEvent.doubleClick(heading);
    heading.textContent = "Scrapped";
    fireEvent.keyDown(heading, { key: "Escape" });
    expect(sentTypes().filter((t) => t === "edit")).toHaveLength(1); // no second edit
    expect(screen.getByRole("heading", { name: "Committed" })).toBeTruthy();
  });

  it("an incoming render cancels an active inline edit (the console is authoritative)", () => {
    deliver("render", { data: { body: draftDoc }, locale: "en" });
    const heading = screen.getByRole("heading", { name: "Hello Draft" });
    fireEvent.doubleClick(heading);
    heading.textContent = "Half-typed";
    deliver("render", { data: { body: draftDoc }, locale: "en" });
    expect(sentTypes()).not.toContain("edit");
    expect(screen.getByRole("heading", { name: "Hello Draft" })).toBeTruthy();
  });

  it("reports hover with a node id and null on out", () => {
    deliver("render", { data: { body: draftDoc }, locale: "en" });
    fireEvent.mouseOver(screen.getByRole("heading", { name: "Hello Draft" }));
    expect(lastOf("hover")[0].payload).toEqual({ nodeId: "t1" });
    fireEvent.mouseOut(screen.getByRole("heading", { name: "Hello Draft" }));
    expect(lastOf("hover")[0].payload).toEqual({ nodeId: null });
  });

  it("selects and hovers a video block from its player element", () => {
    // Regression: the editor render must NOT disable pointer events on the
    // <video> — its annotation wrapper is display:contents, so the element is
    // the only thing that can receive (and bubble) the canvas's mouse events.
    // Inertness comes from hiding the native controls instead.
    // (The controls badge also mounts here and measures; jsdom lacks CSS.escape.)
    vi.stubGlobal("CSS", { escape: (s: string) => s });
    const videoDoc: PlenaryDocument = {
      version: 1,
      root: [
        {
          id: "v1",
          component: "video",
          props: { media: { media_id: "m1", url: "/media/m1/original.mp4" }, controls: true },
        },
      ],
    };
    deliver("render", { data: { body: videoDoc }, locale: "en" });
    const video = document.querySelector("video");
    if (!video) throw new Error("video element not rendered");
    expect(video.style.pointerEvents).not.toBe("none");
    expect(video.hasAttribute("controls")).toBe(false); // editor hides controls

    fireEvent.mouseOver(video);
    expect(lastOf("hover")[0].payload).toEqual({ nodeId: "v1" });
    fireEvent.click(video);
    expect(lastOf("select")[0].payload).toEqual({ nodeId: "v1" });
    vi.unstubAllGlobals();
  });
});

describe("PlenaryBridge — navigation lock", () => {
  /** Append an anchor to the frame and click it; report whether nav was cancelled. */
  function clickLink(container: ParentNode = document.body): boolean {
    const a = document.createElement("a");
    a.href = "/somewhere-else";
    a.textContent = "go";
    container.appendChild(a);
    const event = new MouseEvent("click", { bubbles: true, cancelable: true });
    act(() => {
      a.dispatchEvent(event);
    });
    return event.defaultPrevented;
  }

  it("does not block navigation before the preview is active", () => {
    frame();
    act(() => {
      render(<PlenaryBridge region="body" editorOrigins={[CONSOLE]}>page</PlenaryBridge>);
    });
    expect(clickLink()).toBe(false); // inert page navigates normally
  });

  it("cancels link navigation once the preview is active", () => {
    frame();
    act(() => {
      render(<PlenaryBridge region="body" editorOrigins={[CONSOLE]}>page</PlenaryBridge>);
    });
    deliver("render", { data: { body: draftDoc }, locale: "en" });
    const preview = document.querySelector("[data-plenary-preview]")!;
    expect(clickLink(preview)).toBe(true);
  });

  it("cancels form submits once the preview is active", () => {
    frame();
    act(() => {
      render(<PlenaryBridge region="body" editorOrigins={[CONSOLE]}>page</PlenaryBridge>);
    });
    deliver("render", { data: { body: draftDoc }, locale: "en" });
    const form = document.createElement("form");
    document.querySelector("[data-plenary-preview]")!.appendChild(form);
    const event = new Event("submit", { bubbles: true, cancelable: true });
    act(() => {
      form.dispatchEvent(event);
    });
    expect(event.defaultPrevented).toBe(true);
  });

  it("still selects the block behind a cancelled link click", () => {
    frame();
    act(() => {
      render(<PlenaryBridge region="body" editorOrigins={[CONSOLE]}>page</PlenaryBridge>);
    });
    deliver("render", { data: { body: draftDoc }, locale: "en" });
    // Wrap a rendered block's marker in a link, then click inside it: the block
    // is selected (bubble-phase handler) yet the navigation is cancelled (capture).
    const heading = screen.getByRole("heading", { name: "Hello Draft" });
    const marker = heading.closest("[data-plenary-id]")!;
    const a = document.createElement("a");
    a.href = "/elsewhere";
    marker.parentNode!.insertBefore(a, marker);
    a.appendChild(marker);
    const event = new MouseEvent("click", { bubbles: true, cancelable: true });
    act(() => {
      heading.dispatchEvent(event);
    });
    expect(event.defaultPrevented).toBe(true); // navigation cancelled
    expect(lastOf("select")[0].payload).toEqual({ nodeId: "t1" }); // selection still fired
  });
});

describe("PlenaryBridge — highlight overlay", () => {
  /** Drive the overlay's measure loop by hand: run every pending frame callback. */
  let frames: FrameRequestCallback[];

  function tick() {
    const pending = frames;
    frames = [];
    act(() => {
      for (const cb of pending) cb(0);
    });
  }

  /** The box the highlighted block currently reports. */
  let box: { top: number; left: number; width: number; height: number };

  beforeEach(() => {
    frames = [];
    box = { top: 100, left: 20, width: 200, height: 50 };
    // jsdom has no CSS.escape; the overlay uses it to build its id selector.
    vi.stubGlobal("CSS", { escape: (s: string) => s });
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => frames.push(cb));
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
      () => ({ ...box, right: box.left + box.width, bottom: box.top + box.height, x: box.left, y: box.top, toJSON: () => ({}) }) as DOMRect,
    );

    frame();
    act(() => {
      render(<PlenaryBridge region="body" editorOrigins={[CONSOLE]}>page</PlenaryBridge>);
    });
    deliver("render", { data: { body: draftDoc }, locale: "en" });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  /** The outline elements, identified by the inline style the overlay sets. */
  function outlines(): HTMLElement[] {
    return [...document.querySelectorAll<HTMLElement>('div[style*="position: fixed"][style*="outline"]')];
  }
  function outline(): HTMLElement | null {
    return outlines()[0] ?? null;
  }

  it("draws the outline over the highlighted block", () => {
    deliver("highlight", { selectedId: "t1", hoverId: null });
    expect(outline()?.style.top).toBe("100px");
  });

  it("follows the block when the page scrolls under it", () => {
    deliver("highlight", { selectedId: "t1", hoverId: null });
    expect(outline()?.style.top).toBe("100px");

    box = { ...box, top: 40 }; // the page scrolled down 60px
    tick();

    expect(outline()?.style.top).toBe("40px");
  });

  it("follows the block when a reflow resizes it", () => {
    deliver("highlight", { selectedId: "t1", hoverId: null });

    box = { ...box, height: 320 }; // e.g. an image above it finished loading
    tick();

    expect(outline()?.style.height).toBe("320px");
  });

  it("stops measuring once the highlight is cleared", () => {
    deliver("highlight", { selectedId: "t1", hoverId: null });
    tick();
    deliver("highlight", { selectedId: null, hoverId: null });

    expect(outline()).toBeNull();
    frames = [];
    tick();
    expect(frames).toHaveLength(0); // the loop did not reschedule itself
  });

  it("draws selected and hover outlines with distinct styles", () => {
    deliver("highlight", { selectedId: "t1", hoverId: "t2" });
    const styles = outlines().map((el) => el.style.outline);
    expect(styles).toContain("2px solid #4f46e5"); // selected: strong
    expect(styles).toContain("1px dashed #818cf8"); // hover: lighter
  });

  it("draws only the selected outline when the same block is hovered", () => {
    deliver("highlight", { selectedId: "t1", hoverId: "t1" });
    expect(outlines()).toHaveLength(1);
    expect(outline()?.style.outline).toBe("2px solid #4f46e5");
  });

  describe("when the console draws the chrome (init.overlay)", () => {
    beforeEach(() => {
      // jsdom lays nothing out, so every element reports no client rects.
      vi.spyOn(HTMLElement.prototype, "getClientRects").mockImplementation(
        () => [{}] as unknown as DOMRectList,
      );
      deliver("init", { entryId: "e1", modelKey: "page", editorOrigin: CONSOLE, overlay: true });
    });

    it("reports the highlighted boxes instead of drawing outlines", () => {
      deliver("highlight", { selectedId: "t1", hoverId: "t2" });
      expect(outlines()).toHaveLength(0);
      const [msg, origin] = lastOf("rects");
      expect(origin).toBe(CONSOLE);
      expect(msg.payload).toEqual({
        selected: { x: 20, y: 100, width: 200, height: 50 },
        hover: { x: 20, y: 100, width: 200, height: 50 },
      });
    });

    it("re-reports only when a box moves", () => {
      deliver("highlight", { selectedId: "t1", hoverId: null });
      const count = () => sentTypes().filter((t) => t === "rects").length;
      const before = count();
      tick();
      expect(count()).toBe(before); // still page: nothing new to say

      box = { ...box, top: 40 };
      tick();
      expect(count()).toBe(before + 1);
      expect(lastOf("rects")[0].payload.selected.y).toBe(40);
    });

    it("reports a cleared channel as null", () => {
      deliver("highlight", { selectedId: "t1", hoverId: null });
      deliver("highlight", { selectedId: null, hoverId: null });
      expect(lastOf("rects")[0].payload).toEqual({ selected: null, hover: null });
    });
  });

  it("keeps drawing its own outlines for a console that did not ask for rects", () => {
    deliver("init", { entryId: "e1", modelKey: "page", editorOrigin: CONSOLE });
    deliver("highlight", { selectedId: "t1", hoverId: null });
    expect(outlines()).toHaveLength(1);
    expect(sentTypes()).not.toContain("rects");
  });

  function badge(): HTMLElement | null {
    return document.querySelector("[data-plenary-video-controls-badge]");
  }
  const videoNode = (props: Record<string, unknown>) => ({
    version: 1,
    root: [
      {
        id: "v1",
        component: "video",
        props: { media: { media_id: "m1", url: "/media/m1/original.mp4" }, ...props },
      },
    ],
  });

  it("badges a video that will show controls on the published page", () => {
    deliver("render", { data: { body: videoNode({ controls: true }) }, locale: "en" });
    expect(badge()).toBeTruthy();
    // Anchored inside the block's bottom-left corner (box: top 100, height 50).
    expect(badge()?.style.top).toBe(`${100 + 50 - 26}px`);
    expect(badge()?.style.pointerEvents).toBe("none");
  });

  it("draws no badge when the player's controls are off", () => {
    deliver("render", { data: { body: videoNode({ controls: false }) }, locale: "en" });
    expect(badge()).toBeNull();
  });

  it("draws no badge over a deleted asset's placeholder", () => {
    deliver("render", {
      data: {
        body: videoNode({ controls: true, media: { media_id: "gone", missing: true } }),
      },
      locale: "en",
    });
    expect(badge()).toBeNull();
  });
});

describe("PlenaryBridge — palette drag driven by the console", () => {
  // The browser delivers no drag events over a cross-origin iframe, so the
  // console catches the drag over its own artboard and reports the position
  // here. The bridge's job is to resolve that point against the DOM only it
  // can see, and answer with a tree target.
  beforeEach(() => {
    // jsdom has no hit testing; resolveDrop needs it. Default to "nothing under
    // the cursor", which each test narrows as it needs.
    (document as Document & { elementFromPoint: unknown }).elementFromPoint = () => null;
    frame();
    act(() => {
      render(
        <PlenaryBridge region="body" editorOrigins={[CONSOLE]}>
          page
        </PlenaryBridge>,
      );
    });
    deliver("init", { entryId: "e1", modelKey: "page", editorOrigin: CONSOLE });
    deliver("render", { data: { body: draftDoc }, dom: draftDoc, locale: "en-us" });
  });

  it("answers a drop with the component and a resolved target", () => {
    // jsdom lays nothing out, so every point falls through to the region root —
    // which is the answer a drop on empty canvas space must give anyway.
    deliver("canvasDragDrop", { component: "text", x: 40, y: 60 });

    const drop = lastOf("canvasDrop");
    expect(drop[1]).toBe(CONSOLE);
    expect(drop[0].payload.component).toBe("text");
    expect(drop[0].payload.target).toEqual({ at: "root" });
  });

  it("resolves the point against the block under it", () => {
    const el = screen.getByText("Hello Draft");
    // Give the rendered block a box; resolveDrop measures the marker's child.
    vi.spyOn(el, "getBoundingClientRect").mockReturnValue({
      top: 100, left: 0, width: 400, height: 40, right: 400, bottom: 140, x: 0, y: 100, toJSON: () => ({}),
    } as DOMRect);
    const marker = el.closest("[data-plenary-id]") as HTMLElement;
    (document as Document & { elementFromPoint: unknown }).elementFromPoint = () => el;

    // Above the block's midpoint inserts before it...
    deliver("canvasDragDrop", { component: "text", x: 10, y: 110 });
    expect(lastOf("canvasDrop")[0].payload.target).toEqual({
      at: "before",
      nodeId: marker.getAttribute("data-plenary-id"),
    });

    // ...below it, after.
    deliver("canvasDragDrop", { component: "text", x: 10, y: 130 });
    expect(lastOf("canvasDrop")[0].payload.target).toEqual({
      at: "after",
      nodeId: marker.getAttribute("data-plenary-id"),
    });
  });

  it("says nothing back while the drag is merely moving", () => {
    // Hover is local state (the indicator); only a release is an edit.
    deliver("canvasDragOver", { x: 40, y: 60 });
    deliver("canvasDragLeave", {});
    expect(sentTypes()).not.toContain("canvasDrop");
  });

  it("ignores a drag reported by an origin that is not the editor", () => {
    deliver("canvasDragDrop", { component: "text", x: 40, y: 60 }, "http://evil.test");
    expect(sentTypes()).not.toContain("canvasDrop");
  });
});
