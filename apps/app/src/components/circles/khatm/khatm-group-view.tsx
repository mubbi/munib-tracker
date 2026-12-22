import { addDays } from "@munib-tracker/shared/utils";
import { type Href, useRouter } from "expo-router";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { InvitePanel } from "@/components/circles/invite-panel";
import {
  ManageCircleEntry,
  manageCircleHref,
} from "@/components/circles/manage/manage-circle-entry";
import { CircleDetailError } from "@/components/circles/membership-states";
import { MyMembershipCard } from "@/components/circles/my-membership-card";
import { OwnershipOfferCard } from "@/components/circles/ownership/ownership-offer-card";
import { CircleLoading } from "@/components/circles/query-state";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { useReciteAlongLauncher } from "@/components/quran/quran-recite-launcher";
import { ReciteAlongButton } from "@/components/quran/recite-along-button";
import { ThemedText } from "@/components/themed-text";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Pill } from "@/components/ui/pill";
import { ProgressBar } from "@/components/ui/progress-bar";
import { SectionHeader } from "@/components/ui/section-header";
import { Spacing } from "@/constants/theme";
import { useShareContentCard } from "@/hooks/use-share-content-card";
import { useToday } from "@/hooks/use-today";
import {
  type CircleMember,
  type KhatmPart,
  startKhatmRound,
  type UpdateKhatmInput,
  updateKhatm,
} from "@/lib/circles/api";
import {
  useCircle,
  useCircleAction,
  useCircleMutation,
  useKhatm,
  useKhatms,
} from "@/lib/circles/hooks";
import {
  assignmentModeHintKey,
  classifyKhatmError,
  currentKhatm,
  deadlineState,
  isKhatmManager,
  type KhatmUiAction,
  khatmDealState,
  khatmErrorKey,
  khatmProgress,
  myParts,
  needsDeadlineDecision,
  partStartAyah,
} from "@/lib/circles/khatm";
import { useKhatmDealMutation, useKhatmPartMutation } from "@/lib/circles/khatm-hooks";
import { isTV } from "@/lib/platform/is-tv";
import { JUZ_STARTS } from "@/lib/quran-meta";
import { partPassage } from "@/lib/quran-ref-parse";
import { formatKhatmShare } from "@/lib/share";
import { useToast } from "@/providers/toast-provider";

import { KhatmGrid, KhatmLegend } from "./khatm-grid";
import { khatmPartTitle, khatmStatusLabel } from "./khatm-labels";
import { KhatmPartSheet } from "./khatm-part-sheet";

/** The completion dua is shown BY REFERENCE: the dataset's Qur'anic dua 2:127 (docs/proofs/group-khatm.md). */
export const KHATM_COMPLETION_DUA_ID = "quranic-taqabbal";

const EXTEND_DAYS = 7;
const NO_MEMBERS: readonly CircleMember[] = [];
const SHARE_KEY = "group-khatm";

/** NF-3.18 one khatm group: summary, my parts, the grid, rounds, deadline and settings. */
export function KhatmGroupView({
  circleId,
  khatmId: requestedKhatmId,
  onLeft,
}: {
  circleId: string;
  khatmId?: string;
  onLeft: () => void;
}) {
  const { t } = useTranslation();
  const router = useRouter();
  const toast = useToast();
  const tv = isTV();
  const circle = useCircle(circleId);
  const khatms = useKhatms(circleId);
  const khatmId = requestedKhatmId ?? currentKhatm(khatms.data ?? [])?.id;
  const khatm = useKhatm(circleId, khatmId);
  const me = circle.data?.members.find((m) => m.isMe);
  const myMemberId = me?.memberId ?? circle.data?.myMemberId ?? "";
  const manager = circle.data ? isKhatmManager(circle.data.myRole) : false;
  const parts = useKhatmPartMutation(circleId, khatmId ?? "", myMemberId);
  const members = circle.data?.members ?? NO_MEMBERS;
  const dealer = useKhatmDealMutation(circleId, khatmId ?? "", members);
  const [selected, setSelected] = useState<number | null>(null);
  // Group-wide actions affect every member: each asks first.
  const [confirming, setConfirming] = useState<"nextRound" | "openRemaining" | "deal" | null>(null);
  const recite = useReciteAlongLauncher();
  const { share, isSharing, isGesturePending, SnapshotHost } = useShareContentCard();
  const today = useToday();

  const patch = useCircleMutation((token, input: UpdateKhatmInput) =>
    updateKhatm(token, circleId, khatmId as string, input),
  );
  const nextRound = useCircleAction((token) => startKhatmRound(token, circleId, khatmId as string));

  const detail = khatm.data;
  const progress = useMemo(() => (detail ? khatmProgress(detail) : null), [detail]);
  const selectedPart = detail?.parts.find((p) => p.partNo === selected) ?? null;

  if (circle.isLoading || khatms.isLoading || (khatmId && khatm.isLoading)) {
    return <CircleLoading label={t("khatmGroups.loading")} />;
  }
  // A failed request is never "No khatm yet": that would invite a manager to start a second
  // khatm. Any of the three queries failing shows Retry, which refetches all of them.
  if (circle.isError || !circle.data || khatms.isError || (khatmId && khatm.isError)) {
    return (
      <CircleDetailError
        circleId={circleId}
        // The circle read decides "no longer in this group"; any other failure retries all.
        error={circle.error ?? khatms.error ?? khatm.error}
        // Only circle-level reads decide membership (a deleted khatm's 404 is just a failure).
        membershipError={circle.error ?? khatms.error}
        hadData={circle.error != null && circle.data != null}
        message={t("khatmGroups.loadError")}
        retryLabel={t("khatmGroups.retry")}
        onRetry={() => {
          void circle.refetch();
          void khatms.refetch();
          if (khatmId) void khatm.refetch();
        }}
      />
    );
  }

  const openReader = (part: KhatmPart) => {
    if (!detail) return;
    const start = partStartAyah(detail.unit, part.partNo, JUZ_STARTS);
    if (!start) return;
    if (part.status === "assigned" && part.assigneeMemberId === myMemberId) {
      void parts.run({ partNo: part.partNo, action: "reading" });
    }
    setSelected(null);
    router.push({
      pathname: "/quran/[surah]",
      params: { surah: String(start.surah), ayah: String(start.ayah) },
    } as Href);
  };

  // Recite along with MY part (D68): its first surah share, Follow by default. Reciting
  // never marks the part done — the member still taps "Mark complete".
  const recitePassage = (part: KhatmPart) => {
    if (!detail) return null;
    return partPassage(
      partStartAyah(detail.unit, part.partNo, JUZ_STARTS),
      partStartAyah(detail.unit, part.partNo + 1, JUZ_STARTS),
    );
  };

  const reciteFromSheet = (part: KhatmPart) => {
    const passage = recitePassage(part);
    setSelected(null);
    if (passage) recite.launch(passage);
  };

  const runAction = async (
    part: KhatmPart,
    action: Exclude<KhatmUiAction, "assign" | "reassignStale">,
  ) => {
    if (action === "read") {
      openReader(part);
      return;
    }
    setSelected(null);
    const result = await parts.run({ partNo: part.partNo, action });
    if (!result.ok) {
      toast.error(t(khatmErrorKey(result.error)));
      return;
    }
    if (action === "complete") toast.success(t("khatmGroups.toast.completed"));
    if (action === "claim") toast.success(t("khatmGroups.toast.claimed"));
  };

  const assign = async (part: KhatmPart, memberId: string | null) => {
    setSelected(null);
    const result = await parts.run({ partNo: part.partNo, action: { assign: memberId } });
    if (!result.ok) toast.error(t(khatmErrorKey(result.error)));
  };

  const extend = async () => {
    if (!detail) return;
    const base = detail.deadline && detail.deadline > today ? detail.deadline : today;
    try {
      await patch.mutateAsync({ deadline: addDays(base, EXTEND_DAYS) });
      toast.success(t("khatmGroups.deadline.extended"));
    } catch (error) {
      toast.error(t(khatmErrorKey(classifyKhatmError(error))));
    }
  };

  const openRemaining = async () => {
    try {
      await patch.mutateAsync({ openRemainingParts: true });
      toast.success(t("khatmGroups.deadline.opened"));
    } catch (error) {
      toast.error(t(khatmErrorKey(classifyKhatmError(error))));
    }
  };

  const startRound = async () => {
    try {
      await nextRound.mutateAsync();
    } catch (error) {
      toast.error(t(khatmErrorKey(classifyKhatmError(error))));
    }
  };

  const deadline = detail ? deadlineState(detail.deadline, today) : { kind: "none" as const };
  const statusLine = detail
    ? [
        detail.round > 1 ? t("khatmGroups.round", { round: detail.round }) : null,
        deadline.kind === "upcoming"
          ? t("khatmGroups.deadline.daysLeft", { count: deadline.daysLeft })
          : deadline.kind === "today"
            ? t("khatmGroups.deadline.today")
            : deadline.kind === "passed"
              ? t("khatmGroups.deadline.passed")
              : t("khatmGroups.deadline.none"),
        circle.data.masjidOsmRef ? t("khatmGroups.masjidTagged") : null,
      ]
        .filter(Boolean)
        .join(" · ")
    : "";

  // The branded snapshot (title, group, progress, deadline + app QR) and a text body with
  // the same data — not a capture of the on-screen card, which carries no branding.
  const shareCard = async () => {
    if (!detail || !progress) return;
    const intentionLine = detail.intention
      ? t("khatmGroups.intentionLine", { intention: detail.intention })
      : undefined;
    const progressLabel = t("khatmGroups.progress", { done: progress.done, total: progress.total });
    const fields = {
      title: detail.title,
      circleName: circle.data.name,
      intentionLine,
      progressLabel,
      statusLine: statusLine || undefined,
    };
    const ok = await share({
      message: formatKhatmShare({ intro: t("khatmGroups.share.message"), ...fields }),
      sectionTitle: t("khatmGroups.title"),
      contentLabel: detail.title,
      filenameSlug: "group-khatm",
      shareKey: SHARE_KEY,
      content: { kind: "khatm", fraction: progress.fraction, ...fields },
    });
    if (!ok) toast.error(t("khatmGroups.share.error"));
  };

  const dealParts = async () => {
    const result = await dealer.run();
    if (result.ok) toast.success(t("khatmGroups.deal.done"));
    else toast.error(t(khatmErrorKey(result.error)));
  };

  const deal = detail
    ? khatmDealState(detail, members, { isManager: manager, readOnly: tv })
    : { kind: "none" as const };
  const mine = detail ? myParts(detail, myMemberId).filter((p) => p.status !== "done") : [];

  return (
    <View style={styles.stack}>
      {circle.data.pendingOwnershipTransfer ? <OwnershipOfferCard circle={circle.data} /> : null}
      {manager && !tv && (circle.data.pendingJoinRequests ?? 0) > 0 ? (
        <Card style={styles.gap} testID="khatm-join-requests-banner">
          <ThemedText type="smallBold">
            {t("khatmGroups.requests.waiting", { count: circle.data.pendingJoinRequests })}
          </ThemedText>
          <Button
            size="sm"
            variant="secondary"
            icon={{ ios: "person.badge.plus", android: "person_add", web: "person_add" }}
            label={t("khatmGroups.requests.review")}
            onPress={() => router.push(manageCircleHref(circleId))}
          />
        </Card>
      ) : null}
      {SnapshotHost}
      {detail && progress ? (
        <Card style={styles.gap}>
          <SectionHeader
            title={detail.title}
            subtitle={circle.data.name}
            icon={{ ios: "book.fill", android: "menu_book", web: "menu_book" }}
          />
          {circle.data.visibility === "public" ? (
            <View style={styles.badges}>
              <Pill compact tone="accent" label={t("khatmGroups.public.badge")} />
            </View>
          ) : null}
          {detail.intention ? (
            <ThemedText type="small" themeColor="mutedForeground" testID="khatm-intention">
              {t("khatmGroups.intentionLine", { intention: detail.intention })}
            </ThemedText>
          ) : null}
          <ProgressBar value={progress.fraction} accessibilityLabel={t("a11yProgress.khatm")} />
          <ThemedText type="small" testID="khatm-progress">
            {t("khatmGroups.progress", { done: progress.done, total: progress.total })}
          </ThemedText>
          <ThemedText type="caption" themeColor="mutedForeground">
            {statusLine}
          </ThemedText>
        </Card>
      ) : null}

      {detail?.status === "completed" ? (
        <Card style={styles.gap} accessibilityLabel={t("khatmGroups.complete.title")}>
          <SectionHeader
            title={t("khatmGroups.complete.title")}
            icon={{ ios: "sparkles", android: "auto_awesome", web: "auto_awesome" }}
          />
          <ThemedText type="small" themeColor="mutedForeground">
            {t("khatmGroups.complete.body")}
          </ThemedText>
          <Button
            variant="secondary"
            label={t("khatmGroups.complete.openDua")}
            onPress={() =>
              router.push({
                pathname: "/dua/detail/[id]",
                params: { id: KHATM_COMPLETION_DUA_ID },
              } as Href)
            }
          />
          {manager && !tv ? (
            <Button
              label={t("khatmGroups.complete.nextRound")}
              loading={nextRound.isPending}
              onPress={() => setConfirming("nextRound")}
            />
          ) : null}
        </Card>
      ) : null}

      {detail && manager && !tv && needsDeadlineDecision(detail) ? (
        <Card style={styles.gap}>
          <ThemedText type="smallBold">{t("khatmGroups.deadline.decisionTitle")}</ThemedText>
          <ThemedText type="small" themeColor="mutedForeground">
            {t("khatmGroups.deadline.decisionBody")}
          </ThemedText>
          <Button
            variant="secondary"
            label={t("khatmGroups.deadline.extend", { count: EXTEND_DAYS })}
            disabled={patch.isPending}
            onPress={() => void extend()}
          />
          <Button
            variant="ghost"
            label={t("khatmGroups.deadline.openRemaining")}
            disabled={patch.isPending}
            onPress={() => setConfirming("openRemaining")}
          />
        </Card>
      ) : null}

      {detail && mine.length > 0 && !tv ? (
        <Card style={styles.gap}>
          <SectionHeader title={t("khatmGroups.myParts.title")} />
          {mine.map((part) => {
            const passage = recitePassage(part);
            return (
              <View key={part.partNo} style={styles.myPart} testID={`khatm-my-part-${part.partNo}`}>
                <ThemedText type="smallBold">
                  {khatmPartTitle(detail.unit, part.partNo, t)} · {khatmStatusLabel(part.status, t)}
                </ThemedText>
                {part.stale ? (
                  <ThemedText type="caption" themeColor="mutedForeground">
                    {t("khatmGroups.sheet.staleMine")}
                  </ThemedText>
                ) : null}
                <View style={styles.row}>
                  <Button
                    size="sm"
                    label={t("khatmGroups.action.read")}
                    onPress={() => openReader(part)}
                  />
                  <Button
                    size="sm"
                    variant="secondary"
                    label={t("khatmGroups.action.complete")}
                    disabled={parts.isPending}
                    onPress={() => void runAction(part, "complete")}
                  />
                  {passage ? (
                    <ReciteAlongButton passage={passage} size="sm" variant="secondary" />
                  ) : null}
                </View>
              </View>
            );
          })}
        </Card>
      ) : null}

      {deal.kind === "ready" || deal.kind === "waiting" ? (
        <Card style={styles.gap}>
          <ThemedText type="small" themeColor="mutedForeground">
            {t(deal.kind === "ready" ? "khatmGroups.deal.body" : "khatmGroups.deal.waiting")}
          </ThemedText>
          {deal.kind === "ready" ? (
            <Button
              variant="secondary"
              label={t("khatmGroups.deal.button")}
              loading={dealer.isPending}
              onPress={() => setConfirming("deal")}
            />
          ) : null}
        </Card>
      ) : null}

      {detail ? (
        <Card style={styles.gap}>
          <SectionHeader
            title={t("khatmGroups.grid.title")}
            subtitle={t(assignmentModeHintKey(detail.assignmentMode))}
          />
          <KhatmGrid
            unit={detail.unit}
            parts={detail.parts}
            members={circle.data.members}
            myMemberId={myMemberId}
            onPressPart={tv ? undefined : (part) => setSelected(part.partNo)}
          />
          <KhatmLegend />
        </Card>
      ) : (
        <Card style={styles.gap}>
          <ThemedText type="small" themeColor="mutedForeground">
            {t("khatmGroups.noKhatm")}
          </ThemedText>
          {manager && !tv ? (
            <Button
              label={t("khatmGroups.startKhatm")}
              onPress={() =>
                router.push({ pathname: "/khatm-groups/new", params: { circleId } } as Href)
              }
            />
          ) : null}
        </Card>
      )}

      {detail && !tv ? (
        <Button
          variant="ghost"
          icon={{ ios: "square.and.arrow.up", android: "share", web: "share" }}
          label={
            isGesturePending(SHARE_KEY) ? t("share.tapToShare") : t("khatmGroups.share.button")
          }
          loading={isSharing(SHARE_KEY)}
          onPress={() => void shareCard()}
        />
      ) : null}

      {manager && !tv ? (
        <InvitePanel
          circleId={circleId}
          inviteRole="member"
          shareKind="khatm"
          shareTitle={detail?.title}
          title={t("khatmGroups.invite.title")}
          hint={t("khatmGroups.invite.hint")}
        />
      ) : null}

      <Card style={styles.gap}>
        <ThemedText type="smallBold">{t("khatmGroups.intentionNote.title")}</ThemedText>
        <ThemedText type="small" themeColor="mutedForeground">
          {t("khatmGroups.intentionNote.body")}
        </ThemedText>
      </Card>

      <ManageCircleEntry circleId={circleId} type="khatm_group" myRole={circle.data.myRole} />

      {!tv ? (
        <MyMembershipCard circleId={circleId} me={me} showPause={false} onLeft={onLeft} />
      ) : null}

      {detail ? (
        <KhatmPartSheet
          part={selectedPart}
          unit={detail.unit}
          khatm={detail}
          members={circle.data.members}
          myMemberId={myMemberId}
          isManager={manager}
          busy={parts.isPending}
          onClose={() => setSelected(null)}
          onAction={(part, action) => void runAction(part, action)}
          onAssign={(part, memberId) => void assign(part, memberId)}
          onReciteAlong={recite.available && !tv ? reciteFromSheet : undefined}
        />
      ) : null}
      {recite.sheet}
      <ConfirmDialog
        visible={confirming != null}
        title={confirming ? t(`khatmGroups.confirm.${confirming}.title`) : ""}
        message={confirming ? t(`khatmGroups.confirm.${confirming}.body`) : undefined}
        confirmLabel={
          confirming === "nextRound"
            ? t("khatmGroups.complete.nextRound")
            : confirming === "openRemaining"
              ? t("khatmGroups.deadline.openRemaining")
              : t("khatmGroups.deal.button")
        }
        onConfirm={async () => {
          if (confirming === "nextRound") await startRound();
          else if (confirming === "openRemaining") await openRemaining();
          else if (confirming === "deal") await dealParts();
          setConfirming(null);
        }}
        onClose={() => setConfirming(null)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  stack: { gap: Spacing.three },
  gap: { gap: Spacing.two },
  myPart: { gap: Spacing.one },
  row: { flexDirection: "row", flexWrap: "wrap", gap: Spacing.two },
  badges: { flexDirection: "row" },
});
