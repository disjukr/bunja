import { test } from "node:test";
import { deepStrictEqual, notStrictEqual } from "node:assert";
import { Activity, createElement, memo, useEffect } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { bunja, createBunjaStore, createScope } from "./bunja.ts";
import { BunjaStoreContext, useBunja } from "./react.ts";
import { toBunjaRenderTree } from "../devtools/react/brt.ts";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
const settle = () => new Promise(resolve => setTimeout(resolve, 20));

test("React switches store ownership with equal scope values and exposes store identity", async () => {
  const a = createBunjaStore();
  const b = createBunjaStore();
  const scope = createScope<string>();
  const events: string[] = [];
  let count = 0;
  const model = bunja(() => {
    const id = ++count;
    const value = bunja.use(scope);
    bunja.effect(() => {
      events.push(`start:${id}`);
      return () => { events.push(`stop:${id}`); };
    });
    return { id, value };
  });
  let value: unknown;
  function Consumer() {
    value = useBunja(model, [scope.bind("same")]);
    return null;
  }
  const tree = (store: typeof a) => createElement(BunjaStoreContext.Provider, { value: store }, createElement(Consumer));
  let renderer!: ReactTestRenderer;
  try {
    await act(async () => { renderer = create(tree(a)); });
    const first = value;
    deepStrictEqual(events, ["start:1"]);
    const brt = toBunjaRenderTree((renderer.root as any)._fiber);
    deepStrictEqual(brt[0].type, "component");
    if (brt[0].type === "component") deepStrictEqual(brt[0].bunjaHooks[0].storeId, a.id);
    deepStrictEqual(b.inspect(model).baked, false);
    await act(async () => { renderer.update(tree(b)); });
    await settle();
    notStrictEqual(value, first);
    deepStrictEqual(events, ["start:1", "start:2", "stop:1"]);
    deepStrictEqual(a.inspect(model).baked, true);
    deepStrictEqual(b.inspect(model).baked, true);
  } finally {
    await act(async () => { renderer?.unmount(); });
    await settle();
    a.dispose(); b.dispose();
  }
  deepStrictEqual(events, ["start:1", "start:2", "stop:1", "stop:2"]);
});

test("React Activity reacquires a disposed Bunja when a memoized consumer reconnects", async () => {
  const store = createBunjaStore();
  const events: string[] = [];
  const renders: number[] = [];
  const commits: number[] = [];
  let nextId = 0;
  const model = bunja(() => {
    const id = ++nextId;
    bunja.effect(() => {
      events.push(`start:${id}`);
      return () => { events.push(`stop:${id}`); };
    });
    return id;
  });
  const Consumer = memo(function Consumer() {
    const id = useBunja(model);
    renders.push(id);
    useEffect(() => { commits.push(id); }, []);
    return createElement("span", null, id);
  });
  const tree = (mode: "visible" | "hidden") =>
    createElement(BunjaStoreContext.Provider, { value: store },
      createElement(Activity, { mode, children: createElement(Consumer) })
    );
  let renderer: ReactTestRenderer | undefined;
  try {
    await act(async () => { renderer = create(tree("visible")); });
    deepStrictEqual(events, ["start:1"]);
    await act(async () => { renderer!.update(tree("hidden")); });
    await settle();
    deepStrictEqual(events, ["start:1", "stop:1"]);
    deepStrictEqual(renders, [1]);
    deepStrictEqual(store.snapshot().instances, []);
    await act(async () => { renderer!.update(tree("visible")); });
    // The still-memoized child first replays its effect from the original
    // render. The hook then renders again and binds the new instance.
    deepStrictEqual(commits, [1, 1]);
    deepStrictEqual(renders, [1, 2]);
    deepStrictEqual(renderer!.root.findByType("span").children, ["2"]);
    deepStrictEqual(events, ["start:1", "stop:1", "start:2"]);
    await act(async () => { renderer!.unmount(); });
    renderer = undefined;
    await settle();
    deepStrictEqual(events, ["start:1", "stop:1", "start:2", "stop:2"]);
    deepStrictEqual(store.snapshot().instances, []);
  } finally {
    if (renderer) {
      await act(async () => { renderer?.unmount(); });
      await settle();
    }
    store.dispose();
  }
});
