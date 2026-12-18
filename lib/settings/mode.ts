import { isMode, type Mode } from "../mode";
import { getProfileValue, setProfileValue } from "./profile";

/**
 * 上次使用的模式，落 app.db 的 app_settings 表。
 *
 * 只用于一件事：重新打开应用时回到上次那个模式（app/manifest.ts 的 start_url）。
 * 当前模式本身由地址推导，不从这张表读——别把它当成模式的第二来源。
 */

const KEY = "mode";

/** 缺省 life；取值非法或缺失一律回落 life。dbPath 为 null 时同样回落 life。 */
export function resolveLastMode(dbPath: string | null): Mode {
  if (dbPath === null) return "life";
  const value = getProfileValue(dbPath, KEY);
  return isMode(value) ? value : "life";
}

export function setLastMode(dbPath: string, mode: Mode): void {
  setProfileValue(dbPath, KEY, mode);
}
