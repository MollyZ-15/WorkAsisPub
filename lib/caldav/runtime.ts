import { appDbPath } from "../env";
import { bbdcVault } from "../bbdc/runtime";
import { createCaldavClient } from "./client";
import { CaldavService } from "./service";

export function caldavService(): CaldavService {
  return new CaldavService(appDbPath(), bbdcVault(), createCaldavClient);
}
