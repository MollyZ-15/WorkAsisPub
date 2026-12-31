import {createHash} from "node:crypto";
import {parseFrontmatter} from "@/lib/vault/frontmatter";
import {evidenceSchema,type Evidence,type Period} from "./schema";
import {archiveEvidenceDrafts,archiveIdentity,type ArchiveDocument} from "./archive-evidence-core";
export {archivePeriod,sameArchiveClaim} from "./archive-evidence-core";
export function archiveEvidence(doc:ArchiveDocument,raw:string,scope:Period){
 let data:Record<string,unknown>={},body=raw,validMeta=true;try{({data,body}=parseFrontmatter(raw));}catch{validMeta=false;}
 const parsed=archiveEvidenceDrafts(doc,body,scope,data,validMeta),evidence:Evidence[]=[];
 for(const source of parsed.evidence){const value=evidenceSchema.safeParse({id:createHash("sha256").update(archiveIdentity(source)).digest("hex"),...source});if(value.success)evidence.push(value.data);}
 return {...parsed,evidence:[...new Map(evidence.map(s=>[s.id,s])).values()]};
}

export {scopeArchiveSources} from "./archive-evidence-core";
