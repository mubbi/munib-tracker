import { nextUmrahStep } from "@munib-tracker/shared/utils";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { act, renderHook } from "@testing-library/react-native";

import { DB_KEYS } from "@/db/keys";
import { readJSON, writeJSON } from "@/db/store";
import { defined } from "@/test-support/assert";

import {
  umrahSessionActions as actions,
  umrahSessionStore,
  useActiveUmrahSession,
  useCurrentUmrahSession,
  useEnsureUmrahSessionsLoaded,
  useUmrahSessionActions,
  useUmrahSessions,
  useUmrahSessionsReady,
} from "./umrah-session-store";

beforeEach(async () => {
  await AsyncStorage.clear();
  await act(async () => {
    umrahSessionStore.setState({ sessions: {}, isReady: false });
  });
});

function useUmrah() {
  useEnsureUmrahSessionsLoaded();
  return {
    ready: useUmrahSessionsReady(),
    active: useActiveUmrahSession(),
    current: useCurrentUmrahSession(),
    sessions: useUmrahSessions(),
    actions: useUmrahSessionActions(),
  };
}

describe("umrah-session-store hooks", () => {
  it("loads stored sessions on mount and exposes the active one", async () => {
    const started = await actions.start();
    await act(async () => {
      umrahSessionStore.setState({ sessions: {}, isReady: false });
    });

    const { result } = await renderHook(() => useUmrah());
    await act(async () => {
      await Promise.resolve();
    });

    expect(result.current.ready).toBe(true);
    expect(result.current.active?.id).toBe(started.id);
    expect(result.current.current?.id).toBe(started.id);
    expect(Object.keys(result.current.sessions)).toEqual([started.id]);
    expect(result.current.actions).toBe(actions);
  });

  it("does not reload once the sessions are ready", async () => {
    await actions.load();
    const load = jest.spyOn(umrahSessionStore.getState(), "load");

    await renderHook(() => useEnsureUmrahSessionsLoaded());

    expect(load).not.toHaveBeenCalled();
  });
});

describe("umrah-session-store actions", () => {
  it("reloads through the action singleton", async () => {
    const started = await actions.start();
    await act(async () => {
      umrahSessionStore.setState({ sessions: {}, isReady: false });
    });

    await actions.load();

    expect(umrahSessionStore.getState().isReady).toBe(true);
    expect(umrahSessionStore.getState().sessions[started.id]).toBeDefined();
  });

  it("advances to the next step", async () => {
    const started = await actions.start();
    await actions.advance();
    const session = defined(umrahSessionStore.getState().sessions[started.id], "session");
    expect(session.step).toBe(nextUmrahStep(started.step));
  });

  it("persists travel mode and hair choice", async () => {
    const started = await actions.start();
    await actions.setTravel({ travelMode: "air", flightMiqatAt: "2026-11-30T08:00:00.000Z" });
    await actions.setHairChoice("taqsir");

    const stored = await readJSON<Record<string, { travelMode?: string; hairChoice?: string }>>(
      DB_KEYS.umrahSessions,
      {},
    );
    expect(stored[started.id]).toMatchObject({ travelMode: "air", hairChoice: "taqsir" });
  });

  it("leaves storage untouched when a transition changes nothing", async () => {
    const started = await actions.start();
    await actions.setHairChoice("halq");
    const before = await readJSON<Record<string, { updatedAt: string }>>(DB_KEYS.umrahSessions, {});

    await actions.setHairChoice("halq");

    const after = await readJSON<Record<string, { updatedAt: string }>>(DB_KEYS.umrahSessions, {});
    expect(after[started.id]?.updatedAt).toBe(before[started.id]?.updatedAt);
  });

  it("re-saves the in-memory session when storage lost it", async () => {
    const started = await actions.start();
    await writeJSON(DB_KEYS.umrahSessions, {});

    await actions.setHairChoice("halq");

    const stored = await readJSON<Record<string, { hairChoice?: string }>>(
      DB_KEYS.umrahSessions,
      {},
    );
    expect(stored[started.id]?.hairChoice).toBe("halq");
  });

  it("does nothing without a current session", async () => {
    await actions.advance();
    expect(umrahSessionStore.getState().sessions).toEqual({});
    expect(await readJSON(DB_KEYS.umrahSessions, null)).toBeNull();
  });
});
