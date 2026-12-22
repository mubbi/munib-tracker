import { ApiError } from "@munib-tracker/api-client";
import { fireEvent, screen, waitFor } from "@testing-library/react-native";

import { KhatmCreateForm } from "@/components/circles/khatm/khatm-create-form";
import i18n from "@/i18n";
import { createCircle, createKhatm } from "@/lib/circles/api";
import { useCircleAuth, useCircleMutation } from "@/lib/circles/hooks";
import { useHomeMasjid } from "@/lib/masjid/home-masjid";
import { makeCircleDetail, makeKhatmDetail } from "@/test-support/circles";
import { mockToast } from "@/test-support/mocks/toast-provider";
import { renderWithTheme } from "@/test-support/render";

jest.mock(
  "@/providers/toast-provider",
  () => require("@/test-support/mocks/toast-provider").toastProviderMock,
);
jest.mock("@/lib/circles/api", () => ({
  ...jest.requireActual("@/lib/circles/api"),
  createCircle: jest.fn(),
  createKhatm: jest.fn(),
}));
jest.mock("@/lib/circles/hooks", () => ({
  useCircleMutation: jest.fn(),
  useCircleAuth: jest.fn(() => ({ isAccount: true })),
}));
jest.mock("@/lib/masjid/home-masjid", () => ({ useHomeMasjid: jest.fn(() => null) }));

const t = (key: string, opts?: Record<string, unknown>) => i18n.t(key, opts);

/** `useCircleMutation` stand-in: each call runs the form's own API function with a token. */
const pending = { circle: false, khatm: false };
let mutationIndex = 0;

beforeEach(() => {
  jest.clearAllMocks();
  jest.useFakeTimers({ now: new Date(2026, 10, 24, 10, 0, 0), advanceTimers: true });
  pending.circle = false;
  pending.khatm = false;
  mutationIndex = 0;
  jest.mocked(useHomeMasjid).mockReturnValue(null);
  jest
    .mocked(useCircleAuth)
    .mockReturnValue({ isAccount: true } as ReturnType<typeof useCircleAuth>);
  jest.mocked(createCircle).mockResolvedValue(makeCircleDetail({ id: "c-new" }));
  jest.mocked(createKhatm).mockResolvedValue(makeKhatmDetail());
  jest.mocked(useCircleMutation).mockImplementation(((
    fn: (token: string, vars: unknown) => Promise<unknown>,
  ) => {
    // Render order: makeCircle first, makeKhatm second (repeats each render).
    const which = mutationIndex++ % 2 === 0 ? "circle" : "khatm";
    return { mutateAsync: (vars: unknown) => fn("tok", vars), isPending: pending[which] };
  }) as unknown as typeof useCircleMutation);
});

afterEach(() => {
  jest.useRealTimers();
});

async function renderForm(props: { circleId?: string } = {}) {
  const onCreated = jest.fn();
  await renderWithTheme(<KhatmCreateForm onCreated={onCreated} {...props} />);
  return { onCreated };
}

async function submit() {
  await fireEvent.press(screen.getByText(t("khatmGroups.create.submit")));
}

describe("KhatmCreateForm", () => {
  it("creates the group (named after the default title) then a self-pick juz khatm", async () => {
    const { onCreated } = await renderForm();
    await submit();

    await waitFor(() => expect(onCreated).toHaveBeenCalled());
    expect(createCircle).toHaveBeenCalledWith("tok", {
      type: "khatm_group",
      name: t("khatmGroups.create.defaultTitle"),
    });
    expect(createKhatm).toHaveBeenCalledWith("tok", "c-new", {
      title: t("khatmGroups.create.defaultTitle"),
      unit: "juz",
      assignmentMode: "self_pick",
    });
    expect(onCreated).toHaveBeenCalledWith({ circleId: "c-new", khatm: makeKhatmDetail() });
  });

  it("sends trimmed names, intention, unit, mode and deadline", async () => {
    const { onCreated } = await renderForm();
    await fireEvent.changeText(
      screen.getByLabelText(t("khatmGroups.create.groupName")),
      "  Family  ",
    );
    await fireEvent.changeText(screen.getByLabelText(t("circleMembership.nameLabel")), " Umm Ali ");
    await fireEvent.changeText(screen.getByLabelText(t("khatmGroups.create.title")), " Ramadan ");
    await fireEvent.changeText(
      screen.getByLabelText(t("khatmGroups.create.intention")),
      " For Abu ",
    );
    await fireEvent.press(screen.getByText(t("khatmGroups.unit.hizb")));
    await fireEvent.press(screen.getByText(t("khatmGroups.mode.round_robin")));
    await fireEvent.press(screen.getByText(t("khatmGroups.create.deadlineDays", { count: 7 })));
    expect(screen.getByText(t("khatmGroups.deal.hint"))).toBeTruthy();
    await submit();

    await waitFor(() => expect(onCreated).toHaveBeenCalled());
    expect(createCircle).toHaveBeenCalledWith("tok", {
      type: "khatm_group",
      name: "Family",
      displayName: "Umm Ali",
    });
    expect(createKhatm).toHaveBeenCalledWith("tok", "c-new", {
      title: "Ramadan",
      unit: "hizb",
      assignmentMode: "round_robin",
      intention: "For Abu",
      deadline: "2026-12-01",
    });
  });

  it("names a new group after the khatm title when no group name is given", async () => {
    await renderForm();
    await fireEvent.changeText(
      screen.getByLabelText(t("khatmGroups.create.title")),
      "Laylat al-Qadr",
    );
    await submit();
    await waitFor(() =>
      expect(createCircle).toHaveBeenCalledWith("tok", {
        type: "khatm_group",
        name: "Laylat al-Qadr",
      }),
    );
  });

  it("shows the creator-assigns hint for that mode", async () => {
    await renderForm();
    await fireEvent.press(screen.getByText(t("khatmGroups.mode.creator_assigns")));
    expect(screen.getByText(t("khatmGroups.grid.hint.creator_assigns"))).toBeTruthy();
  });

  it("adds a khatm to an existing circle without creating a group", async () => {
    const { onCreated } = await renderForm({ circleId: "c-k" });
    expect(screen.queryByLabelText(t("khatmGroups.create.groupName"))).toBeNull();
    expect(screen.queryByLabelText(t("circleMembership.nameLabel"))).toBeNull();
    await fireEvent.press(screen.getByText(t("khatmGroups.unit.surah")));
    await fireEvent.press(screen.getByText(t("khatmGroups.create.deadlineDays", { count: 30 })));
    await submit();

    await waitFor(() => expect(onCreated).toHaveBeenCalled());
    expect(createCircle).not.toHaveBeenCalled();
    expect(createKhatm).toHaveBeenCalledWith("tok", "c-k", {
      title: t("khatmGroups.create.defaultTitle"),
      unit: "surah",
      assignmentMode: "self_pick",
      deadline: "2026-12-24",
    });
    expect(onCreated).toHaveBeenCalledWith(expect.objectContaining({ circleId: "c-k" }));
  });

  it("uses the 14-day deadline", async () => {
    await renderForm({ circleId: "c-k" });
    await fireEvent.press(screen.getByText(t("khatmGroups.create.deadlineDays", { count: 14 })));
    await submit();
    await waitFor(() =>
      expect(createKhatm).toHaveBeenCalledWith(
        "tok",
        "c-k",
        expect.objectContaining({ deadline: "2026-12-08" }),
      ),
    );
  });

  describe("home masjid tag", () => {
    const home = { osmType: "node" as const, osmId: "42", name: "Masjid Noor", lat: 1, lon: 2 };

    it("tags the new group with the home masjid when switched on", async () => {
      jest.mocked(useHomeMasjid).mockReturnValue(home);
      await renderForm();
      expect(
        screen.getByText(t("khatmGroups.create.tagMasjidHint", { name: "Masjid Noor" })),
      ).toBeTruthy();
      await fireEvent(
        screen.getByLabelText(t("khatmGroups.create.tagMasjid")),
        "valueChange",
        true,
      );
      await submit();
      await waitFor(() =>
        expect(createCircle).toHaveBeenCalledWith("tok", {
          type: "khatm_group",
          name: t("khatmGroups.create.defaultTitle"),
          masjidOsmRef: "node/42",
        }),
      );
    });

    it("leaves the masjid off while the switch is off", async () => {
      jest.mocked(useHomeMasjid).mockReturnValue(home);
      await renderForm();
      await submit();
      await waitFor(() => expect(createCircle).toHaveBeenCalled());
      expect(jest.mocked(createCircle).mock.calls[0][1]).not.toHaveProperty("masjidOsmRef");
    });

    it("falls back to a generic name for an unnamed home masjid", async () => {
      jest.mocked(useHomeMasjid).mockReturnValue({ ...home, name: undefined });
      await renderForm();
      expect(
        screen.getByText(
          t("khatmGroups.create.tagMasjidHint", { name: t("khatmGroups.create.homeMasjid") }),
        ),
      ).toBeTruthy();
    });

    it("hides the tag for an existing circle", async () => {
      jest.mocked(useHomeMasjid).mockReturnValue(home);
      await renderForm({ circleId: "c-k" });
      expect(screen.queryByText(t("khatmGroups.create.tagMasjid"))).toBeNull();
    });
  });

  it.each([
    [new ApiError("rate", 429), "khatmGroups.error.rateLimited"],
    [new TypeError("Failed to fetch"), "khatmGroups.error.offline"],
  ])("toasts the classified error when creating fails (%s)", async (error, key) => {
    jest.mocked(createKhatm).mockRejectedValueOnce(error);
    const { onCreated } = await renderForm({ circleId: "c-k" });
    await submit();
    await waitFor(() => expect(mockToast.error).toHaveBeenCalledWith(t(key)));
    expect(onCreated).not.toHaveBeenCalled();
  });

  it.each([
    ["circle", "khatm"],
    ["khatm", "circle"],
  ] as const)("disables submit while the %s request is pending", async (busy) => {
    pending[busy] = true;
    const { onCreated } = await renderForm();
    await submit();
    expect(createCircle).not.toHaveBeenCalled();
    expect(onCreated).not.toHaveBeenCalled();
  });

  describe("public listing (D90)", () => {
    const publicSwitch = () => screen.getByLabelText(t("khatmGroups.public.switchTitle"));

    it("creates a private group by default and hides the join mode", async () => {
      await renderForm();
      expect(screen.queryByText(t("khatmGroups.public.joinModeLabel"))).toBeNull();
      await submit();
      await waitFor(() => expect(createCircle).toHaveBeenCalled());
      expect(jest.mocked(createCircle).mock.calls[0][1]).not.toHaveProperty("visibility");
    });

    it("lists the new group publicly with the chosen join mode", async () => {
      await renderForm();
      await fireEvent(publicSwitch(), "valueChange", true);
      await fireEvent.press(screen.getByText(t("khatmGroups.public.joinMode.approval")));
      expect(screen.getByText(t("khatmGroups.public.joinModeHint.approval"))).toBeTruthy();
      await submit();
      await waitFor(() =>
        expect(createCircle).toHaveBeenCalledWith(
          "tok",
          expect.objectContaining({ visibility: "public", joinMode: "approval" }),
        ),
      );
    });

    it("asks guests to sign in instead of listing publicly", async () => {
      jest
        .mocked(useCircleAuth)
        .mockReturnValue({ isAccount: false } as ReturnType<typeof useCircleAuth>);
      await renderForm();
      expect(screen.getByText(t("khatmGroups.public.needsAccount"))).toBeTruthy();
      expect(publicSwitch()).toBeDisabled();
    });

    it("is not offered when adding a khatm to an existing group", async () => {
      await renderForm({ circleId: "c-k" });
      expect(screen.queryByText(t("khatmGroups.public.switchTitle"))).toBeNull();
    });
  });
});
