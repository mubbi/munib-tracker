import { recordAdhkarDay } from "@/hooks/use-adhkar-day-recorder";
import { loadZikrItemsSyncForTests } from "@/lib/search-corpora-test-loader";
import { __setZikrItemsForTests, ZIKR_CORPUS } from "@/lib/zikr";
import { zikrListsStore } from "@/stores/zikr-lists-store";
import { buildZikrItem } from "@/test-support/fixtures/zikr";
import { resetZikrListsStores } from "@/test-support/store";

const DAY = "2026-11-20";
const days = () => zikrListsStore.getState().days;

beforeEach(async () => {
  __setZikrItemsForTests([buildZikrItem({ id: "m-1", categoryId: "morning", targetCount: 3 })]);
  await resetZikrListsStores();
});
afterAll(() => __setZikrItemsForTests(loadZikrItemsSyncForTests()));

describe("recordAdhkarDay", () => {
  it("freezes the day once something was recited", async () => {
    await recordAdhkarDay(DAY, { "m-1": 3 });

    expect(days()[DAY]?.morning).toEqual({ completed: 1, total: 1, started: true });
  });

  it("keeps no record for a day with nothing recited", async () => {
    await recordAdhkarDay(DAY, {});

    expect(days()).toEqual({});
  });

  it("updates a kept day even when its counts go back to zero (an undo)", async () => {
    await recordAdhkarDay(DAY, { "m-1": 1 });
    await recordAdhkarDay(DAY, {});

    expect(days()[DAY]?.morning).toEqual({ completed: 0, total: 1, started: false });
  });

  it("waits for the zikr corpus instead of loading it", async () => {
    const peek = jest.spyOn(ZIKR_CORPUS, "peek").mockReturnValue(undefined);

    await recordAdhkarDay(DAY, { "m-1": 3 });

    expect(days()).toEqual({});
    peek.mockRestore();
  });
});
