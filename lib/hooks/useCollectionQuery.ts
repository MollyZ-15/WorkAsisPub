"use client";

import { useSyncExternalStore } from "react";

const changed = "workasis:collection-query";

function subscribe(callback: () => void) {
  window.addEventListener("popstate", callback);
  window.addEventListener(changed, callback);
  return () => {
    window.removeEventListener("popstate", callback);
    window.removeEventListener(changed, callback);
  };
}

export function useCollectionQuery() {
  const search = useSyncExternalStore(subscribe, () => window.location.search, () => "");
  const set = (key: string, value: string) => {
    const url = new URL(window.location.href);
    if (value) url.searchParams.set(key, value);
    else url.searchParams.delete(key);
    window.history.replaceState(window.history.state, "", url);
    window.dispatchEvent(new Event(changed));
  };
  return { params: new URLSearchParams(search), search, set };
}
