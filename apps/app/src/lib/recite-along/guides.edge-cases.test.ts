import {
  AYAT_AL_KURSI,
  afterSalahPassages,
  fridayHubPassages,
  fridayTopicPassages,
  newMuslimTopicPassages,
  ruqyahHubPassages,
} from "./guides";
import { wholeSurah } from "./passages";

jest.mock("./passages", () => {
  const actual = jest.requireActual("./passages");
  return { ...actual, wholeSurah: jest.fn(actual.wholeSurah) };
});

const wholeSurahMock = wholeSurah as jest.Mock;

afterEach(() => {
  wholeSurahMock.mockImplementation(jest.requireActual("./passages").wholeSurah);
});

describe("recite-along guide passages: de-duplication", () => {
  it("a Kahf topic citing the whole surah lists it once", () => {
    const passages = fridayTopicPassages({
      section: "kahf",
      quran: [{ surah: 18, ayahFrom: 1, ayahTo: 110 }],
    });
    expect(passages).toEqual([{ surah: 18, ayahStart: 1, ayahEnd: 110 }]);
  });

  it("the ruqyah hub lists a passage shared by two topics once", () => {
    const topic = { section: "verses", quran: [{ surah: 2, ayahFrom: 255 }] };
    expect(ruqyahHubPassages([topic, topic])).toEqual([AYAT_AL_KURSI]);
  });
});

describe("recite-along guide passages without surah metadata", () => {
  beforeEach(() => wholeSurahMock.mockReturnValue(null));

  it("the Friday topic keeps only its cited ayahs", () => {
    expect(
      fridayTopicPassages({ section: "kahf", quran: [{ surah: 18, ayahFrom: 1, ayahTo: 10 }] }),
    ).toEqual([{ surah: 18, ayahStart: 1, ayahEnd: 10 }]);
  });

  it("the Friday hub is empty", () => {
    expect(fridayHubPassages()).toEqual([]);
  });

  it("after-salah keeps Ayat al-Kursi only", () => {
    expect(afterSalahPassages()).toEqual([AYAT_AL_KURSI]);
  });

  it("the New Muslim al-Ikhlas topic is empty", () => {
    expect(newMuslimTopicPassages({ id: "who-is-allah" })).toEqual([]);
  });
});
