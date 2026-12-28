import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SWRConfig } from "swr";
import { expect,it } from "vitest";
import AiCard from "@/components/settings/AiCard";
function render(configuration:{configured:boolean;connectionVerified:boolean;enabled?:boolean}) {
  const {enabled=false,...desktopSdk}=configuration;
  return renderToStaticMarkup(React.createElement(SWRConfig,{value:{provider:()=>new Map(),fallback:{
    "/api/settings/ai":{enabled,desktopSdk:{...desktopSdk,model:"deepseek-flash",secureStorage:true,remembered:false,unreadable:false}},
    "/api/ai/config":{ready:false},
  }}},React.createElement(AiCard)));
}
function button(html:string,action:string) {
  const tag=html.match(new RegExp('<button[^>]*data-ai-action="'+action+'"[^>]*>'))?.[0];
  expect(tag).toBeDefined();return tag!;
}
it("guides an unconfigured user and disables actions that cannot work",()=>{
  const html=render({configured:false,connectionVerified:false});
  expect(html).toContain("1. 配置模型和凭据");expect(html).toContain("2. 测试连接");expect(html).toContain("3. 授权使用 AI");
  for(const action of ["configure","clear","test","enable"]) expect(button(html,action)).toContain('disabled=""');
  expect(html).toContain("先输入 API Key 才能保存");
});
it("allows a canary before authorizing task data but refuses early enable",()=>{
  const html=render({configured:true,connectionVerified:false});
  expect(button(html,"test")).not.toContain('disabled=""');
  expect(button(html,"enable")).toContain('disabled=""');
  expect(html).toContain("请先进行连接测试并确认通过");
});
it("allows authorization after a passed canary and always permits disabling",()=>{
  const html=render({configured:true,connectionVerified:true});
  expect(button(html,"enable")).not.toContain('disabled=""');
  expect(button(render({configured:true,connectionVerified:false,enabled:true}),"disable")).not.toContain('disabled=""');
});