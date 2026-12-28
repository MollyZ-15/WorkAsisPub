import { beforeEach, expect, it, vi } from "vitest";

const state=vi.hoisted(()=>({loggedIn:true,configured:false,failure:false,calls:0}));
vi.mock("@/auth",()=>({auth:async()=>state.loggedIn?{user:{id:"fixture"}}:null}));
vi.mock("@/lib/agent/desktop-sdk",()=>({
  desktopSdkEnabled:()=>true,
  desktopSdkConfiguration:()=>({configured:state.configured,model:"deepseek-flash"}),
  initializeDesktopSdkCredentials:async()=>{},
  testDesktopSdkConnection:async(signal:AbortSignal)=>{
    signal.throwIfAborted();
    state.calls++;
    if(state.failure) throw new Error("fixture rejected");
    return {model:"deepseek-flash"};
  },
}));
import { GET, POST } from "@/app/api/ai/health/route";
const request=()=>new Request("https://workasis.invalid/api/ai/health",{method:"POST",body:JSON.stringify({message:"must not be forwarded"})});
beforeEach(()=>{Object.assign(state,{loggedIn:true,configured:false,failure:false,calls:0});});
it("desktop GET never starts the provider, including when configured",async()=>{
  state.configured=true;
  expect((await GET()).status).toBe(405);
  expect(state.calls).toBe(0);
});
it("requires authorization and a configured key",async()=>{
  state.loggedIn=false; expect((await POST(request())).status).toBe(401);
  state.loggedIn=true; expect((await POST(request())).status).toBe(400);
  expect(state.calls).toBe(0);
});
it("a dedicated POST probes the fixed setup connection with no arbitrary message",async()=>{
  state.configured=true;
  const result=await POST(request());
  expect(result.status).toBe(200);
  expect(await result.json()).toMatchObject({ok:true,model:"deepseek-flash"});
  expect(state.calls).toBe(1);
});
it("provider failure is visible and does not claim a passed probe",async()=>{
  state.configured=true;state.failure=true;
  const result=await POST(request());
  expect(result.status).toBe(503);
  expect(await result.json()).toMatchObject({ok:false});
  expect(state.calls).toBe(1);
});