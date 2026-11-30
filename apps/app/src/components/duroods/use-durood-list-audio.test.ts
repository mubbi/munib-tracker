import type { DurudItem } from "@munib-tracker/shared/types";
import { act, renderHook } from "@testing-library/react-native";

import { mockAudioPlayer, resetAudioPlayerMock } from "@/test-support/mocks/audio-player-provider";

import { duroodHasAudio, useDuroodListAudio } from "./use-durood-list-audio";

jest.mock(
  "@/providers/audio-player-provider",
  () => require("@/test-support/mocks/audio-player-provider").audioPlayerProviderMock,
);

const WITH_AUDIO: DurudItem = {
  id: "d1",
  title: "Durood Ibrahimi",
  arabic: "اللَّهُمَّ صَلِّ",
  translation: "O Allah, send prayers",
  reference: "Sahih al-Bukhari 3370",
  audioUri: "https://cdn.example/d1.mp3",
};
const SILENT: DurudItem = { ...WITH_AUDIO, id: "d2", audioUri: undefined };

beforeEach(resetAudioPlayerMock);

describe("duroodHasAudio", () => {
  it("is true only for a recorded recitation", () => {
    expect(duroodHasAudio(WITH_AUDIO)).toBe(true);
    expect(duroodHasAudio(SILENT)).toBe(false);
    expect(duroodHasAudio({ audioUri: "" })).toBe(false);
  });
});

describe("useDuroodListAudio", () => {
  it("reports nothing playing while the player is idle", async () => {
    mockAudioPlayer.current = { id: "d1" };
    const { result } = await renderHook(() => useDuroodListAudio());
    expect(result.current.playingId).toBeNull();
  });

  it.each([
    ["playing", { isPlaying: true }],
    ["buffering", { isBuffering: true }],
  ])("reports the current durood while %s", async (_, state) => {
    Object.assign(mockAudioPlayer, { current: { id: "d1" }, ...state });
    const { result } = await renderHook(() => useDuroodListAudio());
    expect(result.current.playingId).toBe("d1");
  });

  it("reports nothing once the queue has finished or without a track", async () => {
    Object.assign(mockAudioPlayer, {
      current: { id: "d1" },
      isPlaying: true,
      isQueueFinished: true,
    });
    const finished = await renderHook(() => useDuroodListAudio());
    expect(finished.result.current.playingId).toBeNull();

    Object.assign(mockAudioPlayer, { current: null, isQueueFinished: false });
    const empty = await renderHook(() => useDuroodListAudio());
    expect(empty.result.current.playingId).toBeNull();
  });

  it("pauses / resumes the durood already loaded", async () => {
    Object.assign(mockAudioPlayer, { current: { id: "d1" }, isPlaying: true });
    const { result } = await renderHook(() => useDuroodListAudio("/duroods"));
    await act(async () => result.current.toggle(WITH_AUDIO));
    expect(mockAudioPlayer.toggle).toHaveBeenCalledTimes(1);
    expect(mockAudioPlayer.play).not.toHaveBeenCalled();
  });

  it("starts a durood with its reference as subtitle and the list as source", async () => {
    const { result } = await renderHook(() => useDuroodListAudio("/duroods"));
    await act(async () => result.current.toggle(WITH_AUDIO));
    expect(mockAudioPlayer.play).toHaveBeenCalledWith(
      [
        {
          id: "d1",
          title: "Durood Ibrahimi",
          subtitle: "Sahih al-Bukhari 3370",
          uri: "https://cdn.example/d1.mp3",
        },
      ],
      0,
      { sourceHref: "/duroods" },
    );
  });

  it("replays a finished durood from the start and omits a missing source", async () => {
    Object.assign(mockAudioPlayer, { current: { id: "d1" }, isQueueFinished: true });
    const { result } = await renderHook(() => useDuroodListAudio());
    await act(async () => result.current.toggle(WITH_AUDIO));
    expect(mockAudioPlayer.toggle).not.toHaveBeenCalled();
    expect(mockAudioPlayer.play).toHaveBeenCalledWith(
      [expect.objectContaining({ id: "d1" })],
      0,
      undefined,
    );
  });

  it("does nothing for a durood without a recording", async () => {
    const { result } = await renderHook(() => useDuroodListAudio());
    await act(async () => result.current.toggle(SILENT));
    expect(mockAudioPlayer.play).not.toHaveBeenCalled();
    expect(mockAudioPlayer.toggle).not.toHaveBeenCalled();
  });
});
