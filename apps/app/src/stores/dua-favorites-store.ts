import { DB_KEYS } from "@/db/keys";

import {
  createFavoritesStore,
  type FavoritesActions,
  type FavoritesBlob,
  useEnsureFavoritesLoaded,
  useFavoritesOrder,
  useIsInFavorites,
} from "./create-favorites-store";

/**
 * Standalone favorites store for duas — an ordered id list persisted to
 * AsyncStorage (mirrors the zikr-favorites approach) plus a sync watermark, so
 * the change stays additive and cross-platform (no native rebuild).
 */
export type DuaFavoritesBlob = FavoritesBlob;

const api = createFavoritesStore(
  DB_KEYS.duaFavorites,
  DB_KEYS.duaFavoritesUpdatedAt,
  DB_KEYS.duaFavoritesItems,
);

export const duaFavoritesStore = api.store;
export const readDuaFavoritesBlob = api.readBlob;
export const applyRemoteDuaFavorites = api.applyRemote;

export function useEnsureDuaFavoritesLoaded(): void {
  useEnsureFavoritesLoaded(api);
}

export function useFavoriteDuaIds(): string[] {
  return useFavoritesOrder(api);
}

export function useIsFavoriteDua(id: string): boolean {
  return useIsInFavorites(api, id);
}

export function useDuaFavoritesActions(): FavoritesActions {
  return api.actions;
}
