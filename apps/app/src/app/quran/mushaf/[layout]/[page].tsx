import { Redirect, useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";

import { isRemoteEdition } from "@/api/quran-remote";
import { AyahActionSheet } from "@/components/quran/ayah-action-sheet";
import { MushafFontLoading } from "@/components/quran/mushaf-font-loading";
import { OptionPickerSheet } from "@/components/quran/option-picker-sheet";
import { PackPageRenderer } from "@/components/quran/pack-page-renderer";
import { PagePickerSheet } from "@/components/quran/page-picker-sheet";
import { PageReaderFooter } from "@/components/quran/page-reader-footer";
import PagerView, { type PagerViewHandle } from "@/components/quran/pager-view";
import { useBookmarkedAyahSet, useReaderWebKeys } from "@/components/quran/reader-shared";
import { ScreenLayout } from "@/components/screen-layout";
import { Seo } from "@/components/seo/seo";
import { MoreInSettingsLink } from "@/components/settings/more-in-settings-link";
import { IconButton } from "@/components/ui/icon-button";
import { RetryCard } from "@/components/ui/retry-card";
import { TvScrollView } from "@/components/ui/tv-scroll-view";
import { Spacing } from "@/constants/theme";
import { useContentBottomInset } from "@/hooks/use-content-bottom-inset";
import { useIndoPakPack } from "@/hooks/use-indopak-pack";
import { useQuranReadingRecorder } from "@/hooks/use-quran-reading-recorder";
import { useShareContentCard } from "@/hooks/use-share-content-card";
import { useThemeTokens } from "@/hooks/use-theme-tokens";
import { isIndoPakAvailable, isUnicodePackScript } from "@/lib/indopak/config";
import {
  type AyahRef,
  ayahsOnPage,
  indoPakAyahText,
  indoPakPageList,
  pageForAyah,
  pageStartAyah,
} from "@/lib/indopak/layout";
import { asOfferedPackLayout, offeredMushafLayouts } from "@/lib/indopak/offered-layouts";
import { goBackOrReplace } from "@/lib/navigation";
import { getBundledEdition, getPageForAyah, getSurahAyahs, getSurahByNumber } from "@/lib/quran";
import { ayahTracks } from "@/lib/quran-audio";
import { resolvePrimaryEditionId } from "@/lib/quran-surah-reader";
import { routeMetadata } from "@/lib/seo/route-metadata";
import { MUSHAF_LAYOUT_LABEL_KEYS } from "@/lib/settings/defs/quran";
import { updateQuranPrefs } from "@/lib/settings/quran-shortcuts";
import { buildAyahSharePayload } from "@/lib/share";
import { resolveQuranEditionId } from "@/lib/translation-locale";
import { useAudioPlayerContext } from "@/providers/audio-player-provider";
import { usePreferences } from "@/stores/preferences-store";
import { useQuranActions, useQuranPrefs } from "@/stores/quran-store";

const LAST_READ_FLUSH_MS = 600;
/** Pager siblings kept mounted around the visible page. */
const PAGE_MOUNT_WINDOW = 1;
const PAGE_MAX_WIDTH = 680;

/**
 * Indo-Pak mushaf reader (13 / 15 / 16-line prints). Pages follow the chosen
 * print's own numbering; everything shared with the rest of the app (last read,
 * reading log, bookmarks, audio) is keyed by ayah — and by the Madani page where
 * a page number is stored — so switching prints never loses your place.
 *
 * `page` may be `"auto"` with `surah` + `ayah`: open the page that holds the ayah
 * (links from the Madani reader, which can't know this print's numbering).
 */
export default function IndoPakMushafScreen() {
  const router = useRouter();
  const { t } = useTranslation();
  const params = useLocalSearchParams<{
    layout: string;
    page: string;
    surah?: string;
    ayah?: string;
  }>();
  const layoutId = asOfferedPackLayout(params.layout);
  const focus: AyahRef | null =
    params.surah && params.ayah ? { surah: Number(params.surah), ayah: Number(params.ayah) } : null;
  const available = isIndoPakAvailable();
  const pack = useIndoPakPack(layoutId, available && layoutId != null);
  const { colors } = useThemeTokens();
  const contentBottomInset = useContentBottomInset();
  const prefs = useQuranPrefs();
  const { translationLocale, locale: appLocale } = usePreferences();
  const { setLastRead, toggleBookmark, recordProgress } = useQuranActions();
  const readingRecorder = useQuranReadingRecorder();
  const bookmarked = useBookmarkedAyahSet();
  const audio = useAudioPlayerContext();
  const { share, SnapshotHost } = useShareContentCard();
  const pagerRef = useRef<PagerViewHandle>(null);
  const flushRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const layout = pack.layout;
  const text = pack.text;
  const pageCount = layout?.pageCount ?? 1;
  const requestedPage = Number.parseInt(params.page ?? "", 10);
  const [currentPage, setCurrentPage] = useState<number | null>(null);
  // First load: resolve "auto" / the deep-linked ayah to this print's page.
  if (layout && currentPage == null) {
    const initial =
      Number.isFinite(requestedPage) && requestedPage > 0
        ? Math.min(layout.pageCount, requestedPage)
        : focus
          ? pageForAyah(layout, focus.surah, focus.ayah)
          : 1;
    setCurrentPage(initial);
  }
  const page = currentPage ?? 1;
  const [pagePickerOpen, setPagePickerOpen] = useState(false);
  const [layoutPickerOpen, setLayoutPickerOpen] = useState(false);
  const [actionAyah, setActionAyah] = useState<AyahRef | null>(null);

  const pageList = useMemo(() => (layout ? indoPakPageList(layout) : undefined), [layout]);
  const start = layout ? pageStartAyah(layout, page) : null;
  const startMeta = start ? getSurahByNumber(start.surah) : undefined;

  const primaryEditionId = `${resolvePrimaryEditionId(
    prefs.preferredTranslationIds[0],
    resolveQuranEditionId({ translationLocale, locale: appLocale }),
  )}`;
  const bundledEditionId = isRemoteEdition(primaryEditionId) ? "en-pickthall" : primaryEditionId;

  // Last read + reading log are shared with the Madani reader: store the ayah and its Madani page.
  const startSurah = start?.surah;
  const startAyah = start?.ayah;
  useEffect(() => {
    if (startSurah == null || startAyah == null) return;
    if (flushRef.current) clearTimeout(flushRef.current);
    flushRef.current = setTimeout(() => {
      const madaniPage = getPageForAyah(startSurah, startAyah);
      readingRecorder.notePage(madaniPage);
      void recordProgress(startSurah, startAyah);
      void setLastRead(startSurah, startAyah, { page: madaniPage });
    }, LAST_READ_FLUSH_MS);
    return () => {
      if (flushRef.current) clearTimeout(flushRef.current);
    };
  }, [readingRecorder, recordProgress, setLastRead, startSurah, startAyah]);

  // No manual useCallback: the compiler memoizes it (a hand-written dep list
  // can't match, since the first-load resolve above also sets the page in render).
  const navigateToPage = (target: number) => {
    const clamped = Math.min(pageCount, Math.max(1, target));
    setCurrentPage(clamped);
    pagerRef.current?.setPage(clamped - 1);
  };

  const sourceHref = layoutId ? `/quran/mushaf/${layoutId}/${page}` : "/quran";
  const playingId = audio.current?.id;
  const playingAyah = useMemo((): AyahRef | undefined => {
    if (!playingId || !/^\d+:\d+$/.test(playingId)) return undefined;
    const [surah, ayah] = playingId.split(":").map(Number);
    return surah && ayah ? { surah, ayah } : undefined;
  }, [playingId]);
  const fromThisReader = audio.sourceHref?.startsWith("/quran/mushaf/") === true;

  // Follow the recitation across pages when it was started here.
  useEffect(() => {
    if (!layout || !fromThisReader || !playingAyah) return;
    const target = pageForAyah(layout, playingAyah.surah, playingAyah.ayah);
    if (target === page) return;
    setCurrentPage(target);
    pagerRef.current?.setPage(target - 1);
  }, [fromThisReader, layout, page, playingAyah]);

  const playFrom = (surah: number, ayah: number) => {
    const meta = getSurahByNumber(surah);
    const ayahs = getSurahAyahs(surah);
    const index = ayahs.findIndex((a) => a.ayah === ayah);
    if (!meta || index < 0) return;
    audio.play(
      ayahTracks(prefs.preferredReciterDir, meta.nameTransliteration, surah, ayahs),
      index,
      {
        sourceHref,
      },
    );
  };
  const pagePlaying = audio.isPlaying && fromThisReader;
  const playPausePage = () => {
    if (audio.current && fromThisReader) {
      audio.toggle();
      return;
    }
    if (start) playFrom(start.surah, start.ayah);
  };

  const canGoPrev = page > 1;
  const canGoNext = page < pageCount;
  const anySheetOpen = pagePickerOpen || layoutPickerOpen || actionAyah != null;
  useReaderWebKeys(
    {
      // A mushaf is bound right to left: ← is the next page, → the previous.
      onArrow: (key) => navigateToPage(page + (key === "ArrowLeft" ? 1 : -1)),
      onSpace: playPausePage,
    },
    !anySheetOpen && layout != null,
  );

  const switchLayout = (id: string) => {
    const next = offeredMushafLayouts().find((option) => option === id);
    if (!next || next === layoutId) return;
    void updateQuranPrefs({ mushafLayout: next });
    const anchor = start ?? { surah: 1, ayah: 1 };
    if (next === "madani-15") {
      router.replace({
        pathname: "/quran/page/[page]",
        params: { page: String(getPageForAyah(anchor.surah, anchor.ayah)) },
      });
      return;
    }
    router.replace({
      pathname: "/quran/mushaf/[layout]/[page]",
      params: {
        layout: next,
        page: "auto",
        surah: String(anchor.surah),
        ayah: String(anchor.ayah),
      },
    });
  };

  const actionDetail = useMemo(() => {
    if (!actionAyah) return null;
    const meta = getSurahByNumber(actionAyah.surah);
    const uthmani = getSurahAyahs(actionAyah.surah).find((a) => a.ayah === actionAyah.ayah);
    if (!meta || !uthmani) return null;
    return {
      // Glyph prints' codes are unreadable outside their page font: show the Uthmani text.
      arabic:
        (text && pack.script && isUnicodePackScript(pack.script)
          ? indoPakAyahText(text, actionAyah.surah, actionAyah.ayah)
          : null) ?? uthmani.arabic,
      translation:
        getBundledEdition(bundledEditionId, actionAyah.surah)?.[String(actionAyah.ayah)] ?? "",
      surahName: meta.nameTransliteration,
      surahNameEnglish: meta.nameEnglish,
      juz: uthmani.juz,
    };
  }, [actionAyah, bundledEditionId, pack.script, text]);

  if (!available || !layoutId) return <Redirect href="/quran/pages" />;

  const layoutOptions = offeredMushafLayouts().map((id) => ({
    id,
    label: t(MUSHAF_LAYOUT_LABEL_KEYS[id]),
  }));
  const highlight = (playingAyah && fromThisReader ? playingAyah : undefined) ?? focus ?? undefined;

  return (
    <>
      {SnapshotHost}
      <Seo
        path={`/quran/mushaf/${layoutId}/${page}`}
        title={t("quran.pageN", { n: page })}
        description={t(MUSHAF_LAYOUT_LABEL_KEYS[layoutId])}
        index={false}
      />
      <ScreenLayout
        scrollable={false}
        eyebrow={t(MUSHAF_LAYOUT_LABEL_KEYS[layoutId])}
        title={t("quran.pageN", { n: page })}
        subtitle={startMeta ? startMeta.nameTransliteration : undefined}
        onBack={() => goBackOrReplace(router, "/quran")}
        trailing={
          <IconButton
            name={{ ios: "book.pages", android: "menu_book", web: "menu_book" }}
            accessibilityLabel={t("quran.mushafLayout.title")}
            onPress={() => setLayoutPickerOpen(true)}
            size={18}
            tintColor={colors.foreground}
            background={colors.muted}
          />
        }
      >
        <View style={styles.readerBody}>
          {!layout || !text ? (
            <View style={styles.status}>
              {pack.failed ? (
                <RetryCard message={t("quran.indopak.failed")} onRetry={pack.retry} />
              ) : (
                <MushafFontLoading />
              )}
            </View>
          ) : (
            <>
              <PagerView
                ref={pagerRef}
                style={styles.pager}
                initialPage={page - 1}
                offscreenPageLimit={1}
                onPageSelected={(event) => setCurrentPage(event.nativeEvent.position + 1)}
              >
                {Array.from({ length: layout.pageCount }, (_, index) => {
                  const pageNumber = index + 1;
                  if (Math.abs(pageNumber - page) > PAGE_MOUNT_WINDOW) {
                    return <View key={pageNumber} style={styles.placeholder} />;
                  }
                  return (
                    <TvScrollView
                      key={pageNumber}
                      style={styles.pageScroll}
                      contentContainerStyle={[
                        styles.pageContent,
                        { paddingBottom: contentBottomInset },
                      ]}
                      showsVerticalScrollIndicator={false}
                    >
                      <PackPageRenderer
                        layout={layout}
                        text={text}
                        page={pageNumber}
                        fontReady={pack.fontReady}
                        fontFailed={pack.failed}
                        onRetryFont={pack.retry}
                        highlightAyah={
                          highlight &&
                          ayahsOnPage(layout, pageNumber).some(
                            (ref) => ref.surah === highlight.surah && ref.ayah === highlight.ayah,
                          )
                            ? highlight
                            : undefined
                        }
                        onAyahPress={(surah, ayah) => setActionAyah({ surah, ayah })}
                        tvFocusTarget={pageNumber === page ? (focus ?? "first") : undefined}
                      />
                    </TvScrollView>
                  );
                })}
              </PagerView>
              <PageReaderFooter
                currentPage={page}
                totalPages={pageCount}
                canGoPrev={canGoPrev}
                canGoNext={canGoNext}
                onPrev={() => navigateToPage(page - 1)}
                onNext={() => navigateToPage(page + 1)}
                onPlay={playPausePage}
                playing={pagePlaying}
                onOpenPage={() => setPagePickerOpen(true)}
              />
            </>
          )}
        </View>
      </ScreenLayout>

      <PagePickerSheet
        visible={pagePickerOpen}
        selectedPage={page}
        pages={pageList}
        onSelect={navigateToPage}
        onClose={() => setPagePickerOpen(false)}
      />
      <OptionPickerSheet
        visible={layoutPickerOpen}
        title={t("quran.mushafLayout.title")}
        options={layoutOptions}
        selectedId={layoutId}
        onSelect={switchLayout}
        onClose={() => setLayoutPickerOpen(false)}
        footer={
          <MoreInSettingsLink
            settingId="quran.reader.mushafLayout"
            onNavigate={() => setLayoutPickerOpen(false)}
          />
        }
      />
      <AyahActionSheet
        visible={actionAyah != null}
        surah={actionAyah?.surah ?? 1}
        ayah={actionAyah?.ayah ?? 1}
        surahName={actionDetail?.surahName}
        surahNameEnglish={actionDetail?.surahNameEnglish}
        juz={actionDetail?.juz}
        arabic={actionDetail?.arabic}
        translation={actionDetail?.translation}
        isBookmarked={actionAyah ? bookmarked.has(`${actionAyah.surah}:${actionAyah.ayah}`) : false}
        isPlaying={
          actionAyah != null &&
          audio.isPlaying &&
          audio.current?.id === `${actionAyah.surah}:${actionAyah.ayah}`
        }
        onClose={() => setActionAyah(null)}
        onPlay={() => {
          if (!actionAyah) return;
          if (audio.current?.id === `${actionAyah.surah}:${actionAyah.ayah}`) {
            audio.toggle();
            return;
          }
          playFrom(actionAyah.surah, actionAyah.ayah);
        }}
        onBookmark={() => actionAyah && void toggleBookmark(actionAyah.surah, actionAyah.ayah)}
        onShare={() => {
          if (!actionAyah || !actionDetail) return;
          void share({
            ...buildAyahSharePayload(
              actionDetail.arabic,
              actionDetail.translation,
              actionAyah.surah,
              actionAyah.ayah,
              { surahName: actionDetail.surahName, sectionTitle: t("share.sectionQuran") },
            ),
            shareKey: `${actionAyah.surah}:${actionAyah.ayah}`,
          });
        }}
      />
    </>
  );
}

const styles = StyleSheet.create({
  readerBody: { flex: 1 },
  status: { flex: 1, justifyContent: "center", padding: Spacing.three },
  pager: { flex: 1, minHeight: 0 },
  placeholder: { flex: 1 },
  pageScroll: { flex: 1 },
  pageContent: {
    padding: Spacing.three,
    flexGrow: 1,
    width: "100%",
    maxWidth: PAGE_MAX_WIDTH,
    alignSelf: "center",
  },
});

export const generateMetadata = routeMetadata("/quran/mushaf/[layout]/[page]");
