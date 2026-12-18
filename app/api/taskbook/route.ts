import { auth } from "@/auth";
import { tryAppDbPath, vaultPath } from "@/lib/env";
import { listEventPlanIds, listSyncedPlanIds } from "@/lib/caldav/mapping";
import { readEventTimes, type TaskbookCalendarResponse } from "@/lib/caldav/event-times";
import { VaultStore } from "@/lib/vault/store";
import { readTaskbook } from "@/lib/taskbook/store";
import { executeTaskbookMutation } from "@/lib/taskbook/execute";
import {
  TaskbookConflictError,
  TaskbookDataError,
  type TaskbookMutation,
  type TaskbookSnapshot,
} from "@/lib/taskbook/types";
import { parseDomainFilter, type Domain } from "@/lib/mode";

/** 任务书不支持「跨域全貌」:缺省 life,all/非法值由调用方看到 400。 */
function requestDomain(url: string): Domain | Response {
  const domain = parseDomainFilter(new URL(url).searchParams.get("domain"));
  if (domain === null || domain === "all")
    return Response.json({ error: "Invalid domain" }, { status: 400 });
  return domain;
}

export const runtime = "nodejs";

function failure(error: unknown): Response {
  if (
    error instanceof TaskbookConflictError ||
    error instanceof TaskbookDataError
  )
    return Response.json({ error: error.message }, { status: error.status });
  throw error;
}

function withCalendar(snapshot: TaskbookSnapshot, domain: Domain): TaskbookCalendarResponse {
  const appDb = domain === "life" ? tryAppDbPath() : undefined;
  return {
    ...snapshot,
    appleSynced: appDb ? listSyncedPlanIds(appDb) : [],
    appleEvents: appDb ? listEventPlanIds(appDb) : [],
    eventTimes: appDb ? readEventTimes(appDb, snapshot.document.plans) : {},
  };
}

/** Authenticated snapshot read; an absent taskbook is not written on GET. */
export async function GET(request: Request) {
  if (!(await auth()))
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  const domain = requestDomain(request.url);
  if (domain instanceof Response) return domain;
  try {
    const snapshot = await readTaskbook(new VaultStore(vaultPath()), domain);
    return Response.json(withCalendar(snapshot, domain));
  } catch (error) {
    return failure(error);
  }
}

/** POST TaskbookMutation -> TaskbookCalendarResponse; conflicts 409, invalid data 422. */
export async function POST(request: Request) {
  if (!(await auth()))
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  const domain = requestDomain(request.url);
  if (domain instanceof Response) return domain;
  try {
    const mutation: TaskbookMutation = await request.json().catch(() => {
      throw new TaskbookDataError("Invalid JSON");
    });
    const store = new VaultStore(vaultPath());
    const snapshot = await executeTaskbookMutation(store, mutation, domain);
    return Response.json(withCalendar(snapshot, domain));
  } catch (error) {
    return failure(error);
  }
}
