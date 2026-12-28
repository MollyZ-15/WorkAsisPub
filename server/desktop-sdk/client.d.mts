export class DesktopSdkClient {
  constructor(options: {key:string; model:string; history:unknown; root?:string; testPreload?:string});
  turn(message:string, signal?:AbortSignal): Promise<string>;
  close():Promise<void>;
}
