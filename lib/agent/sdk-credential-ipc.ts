import { randomUUID } from "node:crypto";
export type CredentialState = {supported:boolean;remembered:boolean;unreadable?:boolean;credential?:{key:string;model:string}};
type Envelope={type:string;id:string;ok:boolean;result?:CredentialState};
/** Private child->Electron main IPC, inaccessible to the renderer. */
export async function credentialStorage(action:"load"|"save"|"clear",value?:{key:string;model:string}):Promise<CredentialState> {
  if(process.env.WORKASIS_DESKTOP!=="1" || !process.send || !process.connected) {
    if(action==="save") throw new Error("本机加密凭据存储不可用");
    return {supported:false,remembered:false};
  }
  const id=randomUUID();
  return new Promise((resolve,reject)=>{
    const finish=(error?:Error,result?:CredentialState)=>{
      clearTimeout(timeout);
      process.off("message",listener);
      if(error || !result) reject(error??new Error("凭据存储响应无效")); else resolve(result);
    };
    const listener=(raw:unknown)=>{
      const response=raw as Envelope;
      if(response?.type!=="sdk-credential-response"||response.id!==id)return;
      if(!response.ok||typeof response.result?.supported!=="boolean"||typeof response.result.remembered!=="boolean") finish(new Error("本机加密凭据操作失败"));
      else finish(undefined,response.result);
    };
    const timeout=setTimeout(()=>finish(new Error("本机加密凭据操作超时")),5000);
    process.on("message",listener);
    try{process.send!({type:"sdk-credential-request",id,action,value},(error: Error|null)=>{if(error)finish(new Error("本机凭据连接中断"));});}
    catch{finish(new Error("本机凭据连接中断"));}
  });
}
