import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { mobSecureStore } from "../infrastructure/secureStore";
import { useMobSelector } from "./store";

const Favorites = createContext<{ favoriteIds: string[]; toggleFavorite: (id: string) => void } | null>(null);

export function FavoritesProvider({ children }: { children: ReactNode }) {
  const profile = useMobSelector(s => s.session.user?.user_id ?? "guest");
  const key = "favorites_" + profile;
  const [saved, setSaved] = useState<{key: string; ids: string[]} | null>(null);

  useEffect(() => {
    let current = true;
    void mobSecureStore.cacheGet<string[]>(key).then(ids => {
      if (current) setSaved({ key, ids: ids ?? [] });
    }).catch(() => { if (current) setSaved({key, ids: []}); });
    return () => { current = false; };
  }, [key]);

  const favoriteIds = saved?.key === key ? saved.ids : [];
  function toggleFavorite(id: string) {
    if (saved?.key !== key) return;
    const ids = favoriteIds.includes(id) ? favoriteIds.filter(x => x !== id) : [id, ...favoriteIds];
    setSaved({ key, ids });
    void mobSecureStore.cacheSet(key, ids).catch(() => undefined);
  }
  return <Favorites.Provider value={{ favoriteIds, toggleFavorite }}>{children}</Favorites.Provider>;
}

export function useFavorites() {
  const state = useContext(Favorites);
  if (!state) throw new Error("FavoritesProvider is missing");
  return state;
}
