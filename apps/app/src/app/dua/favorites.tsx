import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { ScreenLayout } from "@/components/screen-layout";
import { Seo } from "@/components/seo/seo";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { FavoritesOrderRow } from "@/components/ui/favorites-order-row";
import { RetryCard } from "@/components/ui/retry-card";
import { SkeletonPlaceholder } from "@/components/ui/skeleton";
import { TvUndoButton } from "@/components/ui/tv-undo-button";
import { Spacing } from "@/constants/theme";
import { useContentCorpus } from "@/hooks/use-content-corpus";
import { useUndoToast } from "@/hooks/use-undo-toast";
import { DUA_CORPUS } from "@/lib/content-loaders";
import { formatDuaHeading } from "@/lib/dua-browse";
import { tTv } from "@/lib/i18n/t-tv";
import { goBackOrReplace } from "@/lib/navigation";
import { isTV } from "@/lib/platform/is-tv";
import { routeMetadata } from "@/lib/seo/route-metadata";
import { resolveTranslationField } from "@/lib/translation-locale";
import {
  useDuaFavoritesActions,
  useEnsureDuaFavoritesLoaded,
  useFavoriteDuaIds,
} from "@/stores/dua-favorites-store";
import { usePreferences } from "@/stores/preferences-store";

export default function DuaFavoritesScreen() {
  const router = useRouter();
  const { t } = useTranslation();
  const prefs = usePreferences();
  useEnsureDuaFavoritesLoaded();
  const order = useFavoriteDuaIds();
  const { setOrder, toggle, restore } = useDuaFavoritesActions();
  const undoToast = useUndoToast();
  const {
    items: duaItems,
    ready: corpusReady,
    failed: corpusFailed,
    error: corpusError,
    retry: retryCorpus,
  } = useContentCorpus(DUA_CORPUS);

  const items = order
    .map((id) => duaItems.find((item) => item.id === id))
    .filter((item) => item != null);

  const move = (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= items.length) return;
    // Reorder the *resolved* id list so the rendered index matches the array we
    // mutate — `order` may contain ids that no longer resolve to a dua, which
    // would otherwise make the raw-index swap move the wrong entries.
    const ids = items.map((item) => item.id);
    const moving = ids[index];
    const displaced = ids[target];
    if (moving === undefined || displaced === undefined) return;
    ids[index] = displaced;
    ids[target] = moving;
    void setOrder(ids);
  };

  return (
    <ScreenLayout
      eyebrow={t("dua.detailEyebrow")}
      title={t("dua.favorites")}
      subtitle={t("dua.favSubtitle")}
      onBack={() => goBackOrReplace(router, "/")}
    >
      {/* TV: toasts take no focus — the Undo lives on the page (B-04). */}
      <TvUndoButton controller={undoToast} preferredFocus />
      <Seo path="/dua/favorites" />
      {order.length === 0 ? (
        <EmptyState
          icon={{ ios: "bookmark", android: "bookmark_border", web: "bookmark_border" }}
          title={t("dua.favoritesEmpty")}
          description={tTv(t, "zikr.favEmptyDesc", "zikr.favEmptyDescTv")}
          actionLabel={t("dua.title")}
          onAction={() => router.replace("/dua")}
        />
      ) : corpusFailed ? (
        <RetryCard error={corpusError} onRetry={retryCorpus} />
      ) : !corpusReady ? (
        <SkeletonPlaceholder preset="rows" accessibilityLabel={t("dua.loading")} />
      ) : items.length === 0 ? (
        <EmptyState
          icon={{ ios: "bookmark", android: "bookmark_border", web: "bookmark_border" }}
          title={t("dua.favoritesEmpty")}
          description={tTv(t, "zikr.favEmptyDesc", "zikr.favEmptyDescTv")}
          actionLabel={t("dua.title")}
          onAction={() => router.replace("/dua")}
        />
      ) : (
        // Wide web / tablets: a reorderable list reads best as one capped column
        // (move up / down keeps a linear order). TV keeps the full width.
        <Card style={isTV() ? undefined : styles.listCard}>
          <View style={styles.list}>
            {items.map((item, index) => (
              <FavoritesOrderRow
                key={item.id}
                index={index}
                total={items.length}
                title={formatDuaHeading(item.title)}
                subtitle={item.transliteration ?? resolveTranslationField(item, prefs)}
                onPress={() =>
                  router.push({ pathname: "/dua/detail/[id]", params: { id: item.id } })
                }
                onMove={(direction) => move(index, direction)}
                onRemove={() => {
                  // Undo puts it back at its place in the user's order (B-30).
                  const position = order.indexOf(item.id);
                  void undoToast.run({
                    do: () => toggle(item.id),
                    undo: () => restore(item.id, position),
                    messageKey: "dua.removedToast",
                  });
                }}
                removeAccessibilityLabel={t("dua.unfavorite")}
              />
            ))}
          </View>
        </Card>
      )}
    </ScreenLayout>
  );
}

const styles = StyleSheet.create({
  listCard: { width: "100%", maxWidth: 760, alignSelf: "center" },
  list: {
    gap: Spacing.two,
  },
});

/** Static web <head> from the SEO registry (see src/lib/seo/route-metadata.ts). */
export const generateMetadata = routeMetadata("/dua/favorites");
