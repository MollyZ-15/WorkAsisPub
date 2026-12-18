import { expect, it } from "vitest";
import { dshProxyOrigin, isDirectHost } from "../../lib/agent/dsh-origin";
it.each([
 ["work.example.com","https","https://work.example.com/dsh/"],
 ["101.34.55.246:8443","https","https://101.34.55.246:8443/dsh/"],
 ["localhost:8080","http","http://localhost:8080/dsh/"],
 ["[::1]:8080","http","http://[::1]:8080/dsh/"],
])("keeps DSH on the browser origin %s",(host,proto,want)=>{expect(dshProxyOrigin({requestHost:host,requestProto:proto})).toBe(want);});
it("recognizes direct hosts for legacy callers",()=>{expect(isDirectHost("localhost")).toBe(true);expect(isDirectHost("work.example.com")).toBe(false);});
