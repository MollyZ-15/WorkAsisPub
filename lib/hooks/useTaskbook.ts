"use client";

import { useLayoutEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import useSWR, { useSWRConfig } from "swr";
import type {
  TaskbookCommand,
  TaskbookMutation,
} from "@/lib/taskbook/types";
import { refreshTaskbook } from "./refreshTaskbook";
import type { TaskbookCalendarResponse } from "@/lib/caldav/event-times";
import type { Domain } from "@/lib/mode";

async function snapshotResponse(response: Response): Promise<TaskbookCalendarResponse> {
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw Object.assign(
      new Error(body?.error ?? `Taskbook request failed: ${response.status}`),
      { status: response.status },
    );
  }
  return response.json();
}

/**
 * data is TaskbookCalendarResponse | undefined; error/isLoading describe the SWR GET.
 * mutate(command) installs the acknowledged snapshot in SWR before refreshing dependents.
 * Repeating an identical JSON command after a network/5xx failure retries the
 * same operation ID and expected etag. Keep this hook mounted while retrying.
 * A 4xx rejection ends that attempt; refresh/review before submitting again.
 * Writes are serialized per hook. Callers retain drafts and handle rejected
 * promises (HTTP errors include status). refresh() revalidates all consumers.
 */
export function useTaskbook(domain: Domain = "life") {
  const router = useRouter();
  const { mutate: invalidate } = useSWRConfig();
  const api = `/api/taskbook?domain=${domain}`;
  const { data, error, isLoading } = useSWR<TaskbookCalendarResponse>(
    api,
    async (url: string) => snapshotResponse(await fetch(url)),
  );
  const pending = useRef(new Map<string, TaskbookMutation>());
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const current = useRef(data);
  useLayoutEffect(() => { current.current = data; }, [data]);
  const refresh = () => refreshTaskbook(invalidate, () => router.refresh());

  function mutate(command: TaskbookCommand, expectedEtag?: string): Promise<TaskbookCalendarResponse> {
    const key = JSON.stringify([command, expectedEtag]);
    const run = queue.current.then(async () => {
      let mutation = pending.current.get(key);
      if (!mutation) {
        const snapshot = current.current ?? await snapshotResponse(await fetch(api));
        mutation = {
          operationId: crypto.randomUUID(),
          expectedEtag: expectedEtag ?? snapshot.etag,
          command: JSON.parse(JSON.stringify(command)),
        };
        pending.current.set(key, mutation);
      }
      let snapshot: TaskbookCalendarResponse;
      try {
        snapshot = await snapshotResponse(
          await fetch(api, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(mutation),
          }),
        );
      } catch (error) {
        const status = (error as { status?: number }).status;
        if (status && status >= 400 && status < 500)
          pending.current.delete(key);
        if (status === 409) {
          try { await invalidate(api); } catch { /* Preserve the original conflict. */ }
        }
        throw error;
      }
      current.current = snapshot;
      await invalidate(api, snapshot, { revalidate: false });
      pending.current.delete(key);
      void refreshTaskbook(invalidate, () => router.refresh(), { kind: "plan", key: api, domain }).catch(() => {});
      return snapshot;
    });
    queue.current = run.catch(() => {});
    return run;
  }

  return { data, error, isLoading, mutate, refresh };
}
