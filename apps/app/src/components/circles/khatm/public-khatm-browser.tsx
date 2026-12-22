import { CIRCLE_LIMITS } from "@munib-tracker/shared/circles";
import { type Href, useRouter } from "expo-router";
import type { TFunction } from "i18next";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";

import { CircleAccountGate } from "@/components/circles/account-gate";
import { CircleRetryCard } from "@/components/circles/query-state";
import { CircleSessionGate } from "@/components/circles/session-gate";
import { LabeledInput } from "@/components/records/labeled-input";
import { ThemedText } from "@/components/themed-text";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { Pill } from "@/components/ui/pill";
import { ProgressBar } from "@/components/ui/progress-bar";
import { SearchField } from "@/components/ui/search-field";
import { Sheet } from "@/components/ui/sheet";
import { SkeletonPlaceholder } from "@/components/ui/skeleton";
import { Spacing } from "@/constants/theme";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { attempt } from "@/lib/attempt";
import { cancelJoinRequest, joinPublicKhatm, type PublicKhatm } from "@/lib/circles/api";
import { useCircleAuth, useCircleMutation, usePublicKhatms } from "@/lib/circles/hooks";
import { isTV } from "@/lib/platform/is-tv";
import { isNetworkFailure, isServerFailure, requestFailureMessage } from "@/lib/request-error";
import { useToast } from "@/providers/toast-provider";

const SEARCH_DEBOUNCE_MS = 300;

/** The group screen for a public khatm I'm in (or just joined). */
export function publicKhatmHref(item: Pick<PublicKhatm, "circleId" | "khatmId">): Href {
  return {
    pathname: "/khatm-groups/[id]",
    params: { id: item.circleId, khatmId: item.khatmId },
  } as Href;
}

/**
 * Browse public khatms (D90): signed-in accounts search the groups owners chose
 * to list, see each khatm's title, group, intention and progress (never member
 * names), and join straight away or ask to join. A guest sees a sign-in card —
 * the server serves the list to linked accounts only. Joining asks for the name
 * to show in that group first, like an invite does.
 */
export function PublicKhatmBrowser() {
  const { t } = useTranslation();
  const auth = useCircleAuth();
  const [query, setQuery] = useState("");
  const q = useDebouncedValue(query.trim(), SEARCH_DEBOUNCE_MS);

  if (!auth.hasSession) return <CircleSessionGate />;
  if (!auth.isAccount) {
    return (
      <CircleAccountGate
        title={t("khatmGroups.browse.signInTitle")}
        message={t("khatmGroups.browse.signInBody")}
      />
    );
  }
  return (
    <View style={styles.stack}>
      <SearchField
        value={query}
        onChangeText={(text) => setQuery(text.slice(0, CIRCLE_LIMITS.publicKhatmQueryMaxLength))}
        placeholder={t("khatmGroups.browse.searchPlaceholder")}
        accessibilityLabel={t("khatmGroups.browse.searchLabel")}
      />
      <PublicKhatmList q={q} />
    </View>
  );
}

function PublicKhatmList({ q }: { q: string }) {
  const { t } = useTranslation();
  const list = usePublicKhatms(q);
  const [joining, setJoining] = useState<PublicKhatm | null>(null);
  const items = list.data?.pages.flatMap((page) => page.items) ?? [];

  if (list.isLoading) return <SkeletonPlaceholder preset="card" />;
  if (list.isError && !list.data) {
    return (
      <CircleRetryCard
        message={t("khatmGroups.browse.loadError")}
        onRetry={() => void list.refetch()}
      />
    );
  }
  if (items.length === 0) {
    return (
      <EmptyState
        icon={{ ios: "book", android: "menu_book", web: "menu_book" }}
        title={t(q ? "khatmGroups.browse.emptySearch" : "khatmGroups.browse.empty")}
      />
    );
  }
  return (
    <View style={styles.stack}>
      {items.map((item) => (
        <PublicKhatmCard
          key={item.circleId}
          item={item}
          onJoin={() => setJoining(item)}
          onChanged={() => void list.refetch()}
        />
      ))}
      {list.hasNextPage ? (
        <Button
          variant="secondary"
          label={t("khatmGroups.browse.loadMore")}
          loading={list.isFetchingNextPage}
          onPress={() => void list.fetchNextPage()}
        />
      ) : null}
      {joining ? (
        <JoinSheet
          item={joining}
          onClose={() => setJoining(null)}
          onChanged={() => void list.refetch()}
        />
      ) : null}
    </View>
  );
}

/** One public khatm: what it is, how far along, and the one action that fits. */
function PublicKhatmCard({
  item,
  onJoin,
  onChanged,
}: {
  item: PublicKhatm;
  onJoin: () => void;
  onChanged: () => void;
}) {
  const { t } = useTranslation();
  const router = useRouter();
  const toast = useToast();
  const withdraw = useCircleMutation((token, circleId: string) =>
    cancelJoinRequest(token, circleId),
  );
  const fraction = item.partCount > 0 ? item.doneCount / item.partCount : 0;
  // Circles stay read-only on TV: joining and requests happen on a phone or the web.
  const readOnly = isTV();

  const onWithdraw = async () => {
    const result = await attempt(() => withdraw.mutateAsync(item.circleId));
    if (result.ok) {
      toast.success(t("khatmGroups.browse.withdrawn"));
      onChanged();
      return;
    }
    toast.error(joinFailureMessage(t, result.error));
  };

  return (
    <Card style={styles.gap} testID={`public-khatm-${item.circleId}`}>
      <ThemedText type="smallBold">{item.title}</ThemedText>
      <ThemedText type="caption" themeColor="mutedForeground">
        {[item.circleName, t("khatmGroups.browse.members", { count: item.memberCount })].join(
          " · ",
        )}
      </ThemedText>
      {item.intention ? (
        <ThemedText type="small" themeColor="mutedForeground">
          {t("khatmGroups.intentionLine", { intention: item.intention })}
        </ThemedText>
      ) : null}
      <ProgressBar value={fraction} accessibilityLabel={t("a11yProgress.khatm")} />
      <ThemedText type="small">
        {t("khatmGroups.progress", { done: item.doneCount, total: item.partCount })}
      </ThemedText>
      {item.joinMode === "approval" && item.myState === "none" ? (
        <View style={styles.row}>
          <Pill compact tone="neutral" label={t("khatmGroups.browse.approvalNeeded")} />
        </View>
      ) : null}
      {item.myState === "member" ? (
        <Button
          size="sm"
          variant="secondary"
          label={t("khatmGroups.browse.open")}
          onPress={() => router.push(publicKhatmHref(item))}
        />
      ) : readOnly ? null : item.myState === "requested" ? (
        <View style={styles.gap}>
          <ThemedText type="caption" themeColor="mutedForeground">
            {t("khatmGroups.browse.requested")}
          </ThemedText>
          <Button
            size="sm"
            variant="ghost"
            label={t("khatmGroups.browse.withdraw")}
            loading={withdraw.isPending}
            onPress={() => void onWithdraw()}
          />
        </View>
      ) : item.full ? (
        <ThemedText type="caption" themeColor="mutedForeground">
          {t("khatmGroups.browse.full")}
        </ThemedText>
      ) : (
        <Button
          size="sm"
          label={t(
            item.joinMode === "approval" ? "khatmGroups.browse.ask" : "khatmGroups.browse.join",
          )}
          onPress={onJoin}
        />
      )}
    </Card>
  );
}

/** "Join <group>": the name to show in that group, then join or ask to join. */
function JoinSheet({
  item,
  onClose,
  onChanged,
}: {
  item: PublicKhatm;
  onClose: () => void;
  onChanged: () => void;
}) {
  const { t } = useTranslation();
  const router = useRouter();
  const toast = useToast();
  const [displayName, setDisplayName] = useState("");
  const join = useCircleMutation((token, name: string) =>
    joinPublicKhatm(token, item.circleId, name ? { displayName: name } : {}),
  );
  const title = t("khatmGroups.browse.joinSheetTitle", { name: item.circleName });

  const submit = async () => {
    const result = await attempt(() => join.mutateAsync(displayName.trim()));
    if (!result.ok) {
      toast.error(joinFailureMessage(t, result.error));
      onChanged();
      return;
    }
    onClose();
    if (result.value === "joined") {
      toast.success(t("khatmGroups.browse.joined"));
      router.push(publicKhatmHref(item));
    } else {
      toast.success(t("khatmGroups.browse.requestSent"));
      onChanged();
    }
  };

  return (
    <Sheet accessibilityLabel={title} visible onClose={onClose} variant="center">
      <View style={styles.sheet} accessibilityViewIsModal>
        <ThemedText type="subtitle">{title}</ThemedText>
        <LabeledInput
          label={t("circleMembership.nameLabel")}
          hint={t("circleMembership.nameHint")}
          value={displayName}
          onChangeText={setDisplayName}
          maxLength={CIRCLE_LIMITS.displayNameMaxLength}
          returnKeyType="done"
          onSubmitEditing={() => void submit()}
        />
        <Button
          label={t(
            item.joinMode === "approval" ? "khatmGroups.browse.ask" : "khatmGroups.browse.join",
          )}
          loading={join.isPending}
          onPress={() => void submit()}
        />
        <Button
          variant="ghost"
          label={t("common.cancel")}
          disabled={join.isPending}
          onPress={onClose}
        />
      </View>
    </Sheet>
  );
}

/** Offline / server trouble reads the shared line; anything else one calm sentence. */
function joinFailureMessage(t: TFunction, error: unknown): string {
  if (isNetworkFailure(error) || isServerFailure(error)) return requestFailureMessage(t, error);
  return t("khatmGroups.browse.joinError");
}

const styles = StyleSheet.create({
  stack: { gap: Spacing.three },
  gap: { gap: Spacing.two },
  row: { flexDirection: "row" },
  sheet: { gap: Spacing.three },
});
