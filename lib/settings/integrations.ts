import { wereadStatus } from "@/lib/weread/sync";
import { savedApiKey } from "@/lib/weread/import";
import { BbdcService } from "@/lib/bbdc/service";
import { bbdcVault } from "@/lib/bbdc/runtime";
import { CaldavService } from "@/lib/caldav/service";
import { createCaldavClient } from "@/lib/caldav/client";
import { readXunjiState } from "@/lib/xunji/store";
import { xunjiIntervalMinutes } from "@/lib/xunji/service";
import {
  isConfigured,
  maskSecret,
  resolveString,
  type IntegrationSource,
} from "./credentials";

/**
 * 设置中心聚合状态(issue #30):每个数据源一张卡片。
 * 状态语义:ok 正常 / expired 凭据过期 / error 出错 /
 * pending 待确认 / paused 已暂停 / idle 待同步 /
 * unconfigured 未配置 / not-wired 凭据可存但同步管道未实现。
 * 密钥一律脱敏,完整值不出服务端。
 */

export type IntegrationCardState =
  | "ok"
  | "expired"
  | "error"
  | "pending"
  | "paused"
  | "idle"
  | "unconfigured"
  | "not-wired";

export interface IntegrationCard {
  source: IntegrationSource;
  name: string;
  state: IntegrationCardState;
  message: string;
  configured: boolean;
  /** 脱敏展示(掩码 token、webhook 地址、监听目录等) */
  hints: Record<string, string>;
  lastSyncAt: string | null;
}

export function listIntegrations(
  appDb: string
): IntegrationCard[] {
  const cards: IntegrationCard[] = [];

  const weread = wereadStatus(appDb);
  const wereadCookie = resolveString(appDb, "weread", "cookie", "WEREAD_COOKIE");
  cards.push({
    source: "weread",
    name: "微信读书",
    state: weread.state,
    message: weread.message,
    configured: wereadCookie !== "" || savedApiKey(appDb) !== "",
    hints:
      wereadCookie !== "" ? { cookie: maskSecret(wereadCookie) } : {},
    lastSyncAt: weread.lastSyncAt,
  });

  const xunjiKey = resolveString(appDb, "xunji", "apiKey", "XUNJI_API_KEY");
  const xunjiHabit = resolveString(appDb, "xunji", "habitId", "XUNJI_HABIT_ID");
  const xunjiState = readXunjiState(appDb);
  cards.push({
    source: "xunji",
    name: "训记",
    state:
      xunjiKey === ""
        ? "unconfigured"
        : xunjiHabit === ""
          ? "pending"
          : xunjiState.authExpired
            ? "expired"
            : xunjiState.lastError
              ? "error"
              : !xunjiState.lastSyncAt
                ? "idle"
                : "ok",
    message:
      xunjiKey === ""
        ? "在训记 App 申请 Open API / LLM Key 后填入"
        : xunjiHabit === ""
          ? "请绑定关联习惯,否则同步不会打卡"
          : xunjiState.authExpired
            ? "API Key 无效或已过期,请重新填入"
            : xunjiState.lastError
              ? xunjiState.lastError
              : !xunjiState.lastSyncAt
                ? "已配置,等待首次同步"
                : process.env.WORKASIS_DESKTOP === "1" ? "手动拉取训练记录，按关联习惯打卡" : "定时拉取训记训练记录,有训练即自动打卡",
    configured: xunjiKey !== "",
    hints: {
      ...(xunjiKey !== "" ? { apiKey: maskSecret(xunjiKey) } : {}),
      intervalMinutes: String(xunjiIntervalMinutes(appDb)),
      habitId: xunjiHabit,
    },
    lastSyncAt: xunjiState.lastSyncAt ?? null,
  });

  const bbdc = new BbdcService(appDb, bbdcVault(appDb), "").status();
  cards.push({
    source: "bbdc",
    name: "不背单词",
    state: !bbdc.configured ? "unconfigured"
      : bbdc.failure ? "error"
      : bbdc.requiresConfirmation ? "pending"
      : bbdc.paused ? "paused"
      : !bbdc.lastSuccessAt ? "idle" : "ok",
    message: bbdc.message,
    configured: bbdc.configured,
    hints: {},
    lastSyncAt: bbdc.lastSuccessAt,
  });

  const calUser = resolveString(appDb, "calendar", "username", "CALDAV_USERNAME");
  const caldav = new CaldavService(appDb, bbdcVault(appDb), createCaldavClient).status();
  cards.push({
    source: "calendar",
    name: "苹果日历",
    state: !caldav.configured
      ? "unconfigured"
      : caldav.failure
        ? "error"
        : caldav.paused
          ? "paused"
          : !(caldav.collections?.length && caldav.selected.length)
            ? "pending"
            : !caldav.lastSuccessAt
              ? "idle"
              : "ok",
    message: caldav.message,
    configured: caldav.configured,
    hints: caldav.configured ? { username: maskSecret(calUser) } : {},
    lastSyncAt: caldav.lastSuccessAt,
  });

  return cards;
}
