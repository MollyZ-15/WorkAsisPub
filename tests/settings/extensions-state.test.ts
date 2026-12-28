import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect,it,vi } from "vitest";
vi.mock("server-only", () => ({}));
import { setCredential } from "@/lib/settings/credentials";
import { listIntegrations } from "@/lib/settings/integrations";

it("keeps the existing official WeRead API key visible without exposing it", async()=>{
  const dir=await mkdtemp(path.join(tmpdir(),"workasis-ext-"));
  try {
    const db=path.join(dir,"app.db");
    expect(listIntegrations(db).find(card=>card.source==="weread")?.configured).toBe(false);
    const key="wrk-synthetic-test-only";
    setCredential(db,"weread-api-key",{key});
    const card=listIntegrations(db).find(card=>card.source==="weread");
    expect(card?.configured).toBe(true);
    expect(JSON.stringify(card)).not.toContain(key);
  }finally{await rm(dir,{recursive:true,force:true})}
});
