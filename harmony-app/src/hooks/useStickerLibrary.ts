import { useEffect, useState } from 'react';
import { STICKER_UPDATED_EVENT, defaultLibraryState } from '../lib/stickers';
import type { StickerLibraryState } from '../lib/stickers';
import { loadStickerLibrary } from '../lib/sticker-store';

/** 订阅贴纸库变化：设置页增删改后，随感页托盘和设置页自身都会自动刷新 */
export function useStickerLibrary(): StickerLibraryState {
  const [library, setLibrary] = useState<StickerLibraryState>(() => defaultLibraryState());

  useEffect(() => {
    let alive = true;
    const sync = () => {
      loadStickerLibrary()
        .then((next) => {
          if (alive) setLibrary(next);
        })
        .catch(() => {});
    };
    sync();
    window.addEventListener(STICKER_UPDATED_EVENT, sync);
    return () => {
      alive = false;
      window.removeEventListener(STICKER_UPDATED_EVENT, sync);
    };
  }, []);

  return library;
}
