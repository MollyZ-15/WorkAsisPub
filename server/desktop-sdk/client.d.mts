export class DesktopSdkClient {
  constructor(options: {key:string; model:string; history:unknown; root?:string; testPreload?:string; writing?:boolean;testTiming?:{idleMs:number;maxIdleMs:number;hardMs:number}});
  turn(message:string, signal?:AbortSignal, options?:{onText?:(text:string)=>void;onProgress?:(progress:import("../../lib/agent/dsh-native").NativeTurnProgress)=>void}): Promise<string>;
  close():Promise<void>;
}
