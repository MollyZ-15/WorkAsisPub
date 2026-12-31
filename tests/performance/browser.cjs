const http=require("node:http");
const assert=require("node:assert/strict");
const esbuild=require("esbuild");
const {chromium}=require("../playwright.cjs");
(async()=>{
 const bundle=await esbuild.build({entryPoints:["tests/performance/browser.tsx"],bundle:true,write:false,jsx:"automatic",define:{"process.env.NODE_ENV":'"development"'},plugins:[{name:"router",setup(b){b.onResolve({filter:/^next\/(navigation|link)$/},a=>({path:a.path,namespace:"router"}));b.onLoad({filter:/.*/,namespace:"router"},a=>({contents:a.path.endsWith("navigation")?'export const usePathname=()=>location.pathname; export const useRouter=()=>({refresh(){}})':'import React from "react"; export default function Link(props){return React.createElement("a",props)}',loader:"js",resolveDir:process.cwd()}));}}]});
 const css=await require("../taskbook/browser-styles.cjs")();
 let streamCase=null;
 const server=http.createServer((req,res)=>{
  if(req.url==="/api/work/performance"&&req.method==="POST"&&streamCase){
   const mode=streamCase;
   req.resume();req.on("end",()=>{
    res.writeHead(200,{"content-type":"text/event-stream; charset=utf-8","cache-control":"no-cache","x-accel-buffering":"no"});
    res.write(": started\r\n\r\n");
    const jobId="stream-job-1";
    const send=(obj)=>res.write("data: "+JSON.stringify(obj)+"\r\n\r\n");
    send({type:"progress",progress:{phase:"writing",stage:"write",done:1,total:1,jobId,elapsed:7,activity:"waiting",sourceCount:5,lastEventAge:2,outputChars:0}});
    // Split CRLF plus a multibyte CJK character across network writes.
    const frame=Buffer.from("data: "+JSON.stringify({type:"text_replace",text:mode==="cancel"?"实时部分第一段。":mode==="reject"?"续写后待核验正文。":"核验前完整正文。",verified:false})+"\r\n\r\n");
    const split=frame.indexOf(Buffer.from(mode==="cancel"?"实":mode==="reject"?"续":"核"))+1;
    res.write(frame.subarray(0,split));
    const first=setTimeout(()=>{
     if(res.destroyed)return;
     res.write(frame.subarray(split,frame.length-1));
     res.write(frame.subarray(frame.length-1));
     send({type:"progress",progress:{phase:"writing",stage:"write",done:1,total:1,jobId,elapsed:8,activity:"streaming",sourceCount:5,lastEventAge:0,outputChars:8}});
     if(mode==="cancel")return;
     const last=setTimeout(()=>{
      if(res.destroyed)return;
      if(mode==="reject")send({type:"terminal",status:"error",error:"证据校验失败，临时正文已保留"});
      else send({type:"terminal",status:"success",result:{content:"已核验完整正文。",reviewed:true,jobId:"stream-job-1",warnings:[],coverage:{total:5,processed:5,batches:1,failed:0,omitted:0,contributions:1,selected:1},evidence:[],historyRefs:[]}});
      res.end();
     },850);
     res.once("close",()=>clearTimeout(last));
    },120);
    res.once("close",()=>clearTimeout(first));
   });return;
  }
  res.setHeader("content-type",req.url==="/bundle.js"?"text/javascript":"text/html; charset=utf-8");res.end(req.url==="/bundle.js"?bundle.outputFiles[0].text:'<meta name="viewport" content="width=device-width, initial-scale=1"><style>'+css.css+'</style><main class="px-5 py-6 md:px-8 md:py-7 md:pb-8"><div id="root"></div></main><script src="/bundle.js"></script>')
 });
 await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
 let browser;try{
  browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH,args:["--no-sandbox"]}:{})});
  for(const width of [390,1280]){
   const page=await browser.newPage({viewport:{width,height:850}});
   await page.addInitScript(()=>Object.defineProperty(navigator,"clipboard",{configurable:true,value:{writeText:async text=>{window.__copied=text}}}));
   const errors=[];page.on("pageerror",e=>errors.push(e.message));page.on("dialog",d=>d.dismiss());
   let failed=true;const generated=[], saved=[];
   let docs=[{rel:"Work/绩效/2025/旧绩效.md",mode:"performance",title:"旧绩效",folder:"2025",excerpt:""},{rel:"Work/各种获奖/旧获奖.md",mode:"award",title:"旧获奖",folder:"",excerpt:""}];
   const extraHistory=Array.from({length:5},(_,i)=>({rel:`Work/绩效/202${i}/历史样例${i}.md`,mode:"performance",title:`历史样例${i}`,folder:`202${i}`,excerpt:""}));docs.push(...extraHistory);
   const archived="一、历史总结\n第一项 **技术成果**\n第二项验证结果\n\n3. 项目甲\n   - 验证步骤\n4. 项目乙\n\n| 项 | 值 |\n| --- | --- |\n| A | B |\n\n```text\nline 1\nline 2\n```";
   const archivedAward="历史报奖第一行\n第二行保留";
   const originals=new Map([[docs[0].rel,{...docs[0],content:archived,etag:"old"}],[docs[1].rel,{...docs[1],content:archivedAward,etag:"old-award"}]]);
   let document=originals.get(docs[0].rel);
   const reviewItems=[{kind:"year",id:"2026",excerpt:"同覆盖结束年"},{kind:"month",id:"2026-12",excerpt:"同覆盖结束月"},{kind:"week",id:"2026-12-W5",excerpt:"同覆盖结束碎片"},{kind:"week",id:"2026-12-W4",excerpt:"同周十二月"},{kind:"week",id:"2026-W53",excerpt:"跨年目标周"}];
   await page.route("**/api/**",async route=>{
    const u=new URL(route.request().url());
    if(u.pathname==="/api/settings/ai")return route.fulfill({json:{enabled:true,desktopSdk:{configured:true}}});
    if(u.pathname!=="/api/work/performance")return route.fulfill({json:u.pathname==="/api/review/history"?{items:reviewItems}:u.pathname==="/api/review"?{id:"2026-12",kind:"month",status:"confirmed",confirmed:"原复盘内容"}:u.pathname==="/api/diary"?{items:[{date:"2026-12-31",excerpt:"同覆盖结束日"},{date:"2026-12-27",excerpt:"同周十二月日记"}]}:u.pathname==="/api/musings"?{items:[],dirs:[]}:{items:[],notes:"日记正文",date:"2026-12-30"}});
    if(route.request().method()==="GET")return route.fulfill({json:u.searchParams.has("drafts")?{drafts:u.searchParams.get("drafts")==="performance"?[{id:"temporary-chat",origin:"chat",period:{from:"2026-01-01",to:"2026-12-30"},preview:"聊天待确认稿"}]:[]}:u.searchParams.has("draftJob")?{content:"聊天待确认稿",reviewed:true,jobId:"temporary-chat",reviewKind:"same-session-semantic-review",warnings:[],coverage:{total:3,processed:3,batches:1,failed:0,omitted:0,contributions:1,selected:1},evidence:[],historyRefs:[],scope:{period:{from:"2026-01-01",to:"2026-12-30"},goals:[],limit:1500,requirements:"",styleRefs:[],history:true},origin:"chat"}:u.searchParams.has("history")?{documents:docs}:u.searchParams.has("goals")?{goals:[{key:"stable-id",title:"年度目标",category:"工作"},{key:"secondary-id",title:"辅助目标",category:"工作"}],warnings:[]}:u.searchParams.has("summary")?{counts:{task:1,achievement:1,review:1,archive:2},total:5,warnings:[]}:u.searchParams.has("prompt")?{rel:"workasis/prompts/work-performance-review.md",content:"原模板",etag:"tmpl"}:originals.get(u.searchParams.get("document"))??document});
    const b=route.request().postDataJSON();
    if(b.action==="auto"){generated.push(b);if(streamCase)return route.continue();if(failed){failed=false;return route.fulfill({status:422,json:{error:"暂未通过检视"}})}
     const content=b.mode==="award"?"报奖词：完成32项指标验证。":"绩效：完成32项指标验证。";
     return route.fulfill({contentType:"text/event-stream",body:": started\n\ndata: "+JSON.stringify({progress:{stage:"extract",done:1,total:1}})+"\n\ndata: "+JSON.stringify({result:{content,reviewed:true,jobId:"verified-fixture-job",warnings:[],coverage:{total:3,processed:3,batches:1,failed:0,omitted:0,contributions:1,selected:1},evidence:[],historyRefs:[]}})+"\n\n"});
    }
    if(b.action==="saveDocument"){saved.push(b);document={rel:"Work/各种获奖/新获奖.md",mode:b.mode,title:"新获奖",content:b.content,etag:"new"};docs=[...docs,{...document,folder:"",excerpt:""}];return route.fulfill({json:document});}
    if(b.action==="updateDocument"){assert.equal(b.etag,"new");document={...document,content:b.content,etag:"edited"};return route.fulfill({json:document});}
    throw Error("unexpected "+b.action);
   });
   await page.goto("http://127.0.0.1:"+server.address().port+"/work/timeline");
   await page.getByText("原复盘内容").waitFor();
   const openArchive=async()=>{if(width<768){const toggle=page.getByRole("button",{name:/历史存档/});if(await toggle.count()&&await toggle.getAttribute("aria-expanded")==="false")await toggle.click()}};
   const archive=page.getByRole("complementary",{name:"历史存档"});
   await openArchive();
   const search=archive.getByRole("searchbox",{name:"搜索存档"});
   await search.fill("同覆盖结束");
   await archive.getByText("同覆盖结束月",{exact:true}).waitFor();
   assert.deepEqual(await archive.locator("button").filter({hasText:/同覆盖结束/}).allTextContents().then(xs=>xs.map(x=>x.match(/同覆盖结束[年月碎片日]+/)[0])),["同覆盖结束年","同覆盖结束月","同覆盖结束碎片"]);
   await search.fill("跨年目标周");
   await archive.getByText("跨年目标周",{exact:true}).click();
   await openArchive();await search.clear();
   const cross=archive.getByText("跨年目标周",{exact:true});
   await cross.waitFor();
   assert.equal(await cross.evaluate(el=>{const d=el.closest("details");return d.open&&d.querySelector("summary").textContent.trim()==="1 月"&&d.parentElement.closest("details").open&&d.parentElement.closest("details").querySelector("summary").textContent.trim()==="2027 年"}),true);
   await page.locator('[aria-label="存档类型筛选"]').getByRole("button",{name:"绩效",exact:true}).click();
   await archive.getByRole("button",{name:"旧绩效",exact:true}).click();
   const writing=page.getByRole("article",{name:"绩效"});
   const paragraph=writing.locator("p").filter({hasText:"第一项"}).first();
   await paragraph.waitFor();
   assert.equal(await paragraph.evaluate(el=>getComputedStyle(el).whiteSpace),"pre-wrap");
   assert.equal(await paragraph.innerText(),"一、历史总结\n第一项 技术成果\n第二项验证结果");
   assert.equal(await writing.locator("ol li ul li").innerText(),"验证步骤");
   assert.equal(await writing.locator("table tbody td").first().innerText(),"A");
   assert.equal(await writing.locator("pre code").innerText(),"line 1\nline 2");
   await writing.getByRole("button",{name:"复制正文"}).click();
   assert.equal(await page.evaluate(()=>window.__copied),archived);
   await writing.getByRole("button",{name:"编辑",exact:true}).click();
   await writing.getByRole("button",{name:"复制正文"}).click();
   assert.equal(await page.evaluate(()=>window.__copied),archived);
   await writing.getByRole("button",{name:"取消编辑"}).click();
   await openArchive();
   await page.locator('[aria-label="存档类型筛选"]').getByRole("button",{name:"获奖",exact:true}).click();
   await archive.getByRole("button",{name:"旧获奖",exact:true}).click();
   const award=page.getByRole("article",{name:"获奖"});
   const awardParagraph=award.locator("p").filter({hasText:"历史报奖第一行"});
   await awardParagraph.waitFor();assert.equal(await awardParagraph.innerText(),archivedAward);
   await award.getByRole("button",{name:"复制正文"}).click();
   assert.equal(await page.evaluate(()=>window.__copied),archivedAward);

   await page.getByRole("button",{name:"＋ 绩效",exact:true}).click();
   await page.getByRole("button",{name:"生成初稿"}).waitFor();
   await page.getByText(/2 条档案材料/).waitFor();
   const recent=page.getByRole("combobox",{name:"载入临时 AI 草稿"});
   await recent.selectOption("temporary-chat");await page.getByText("初稿待确认",{exact:true}).waitFor();assert.equal(saved.length,0);
   page.removeAllListeners("dialog");page.on("dialog",d=>d.accept());await page.getByRole("button",{name:"取消编辑"}).click();
   page.removeAllListeners("dialog");page.on("dialog",d=>d.dismiss());
   await page.getByRole("button",{name:"生成初稿"}).waitFor();
   await page.getByText(/写作要求（可选）/).click();
   await page.getByRole("textbox",{name:"搜索历史资料"}).fill("历史样例");
   for(let i=0;i<5;i++)await page.getByRole("checkbox",{name:new RegExp("历史样例"+i)}).check();
   assert.equal(await page.getByText("指定历史参考（已选 5 篇）",{exact:true}).count(),1);
   await page.getByRole("combobox",{name:"历史年份"}).selectOption("2023");
   assert.equal(await page.getByRole("checkbox",{name:/历史样例3/}).isChecked(),true);
   await page.getByText(/写作要求（可选）/).click();
   await page.getByText("全部工作记录",{exact:true}).first().click();
   const annual=page.getByRole("checkbox",{name:/年度目标/});const secondary=page.getByRole("checkbox",{name:/辅助目标/});
   await annual.waitFor();assert.equal(await annual.isChecked(),true);assert.equal(await secondary.isChecked(),true);
   await page.getByRole("button",{name:"清除",exact:true}).click();assert.equal(await page.getByRole("button",{name:"生成初稿"}).isDisabled(),true);assert.equal(await annual.isChecked(),false);
   await page.getByRole("button",{name:"全选",exact:true}).click();assert.equal(await annual.isChecked(),true);assert.equal(await secondary.isChecked(),true);
   await page.getByRole("button",{name:"生成初稿"}).click();
   await page.getByRole("alert").filter({hasText:"暂未通过检视"}).waitFor();
   await page.getByRole("button",{name:"生成初稿"}).click();
   await page.getByText("初稿待确认",{exact:true}).waitFor();
   assert.deepEqual(generated.map(x=>x.goals),[[],[]]);assert(generated.every(x=>x.history&&x.styleRefs.length===5));
   // Filtering never replaces the unsaved draft or prompts for discard.
   await page.locator('[aria-label="存档类型筛选"]').getByRole("button",{name:"获奖",exact:true}).click();
   await page.getByText("初稿待确认",{exact:true}).waitFor();
   // Cancel before changing type; navigation guard would preserve the unsaved content.
   await page.getByRole("button",{name:"取消编辑"}).click(); // dismiss confirmation preserves it
   await page.getByRole("button",{name:"＋ 报奖",exact:true}).click();
   await page.getByText("初稿待确认",{exact:true}).waitFor();
   // Reopen a clean page to test independent award scope.
   page.removeAllListeners("dialog");page.on("dialog",d=>d.accept());
   await page.getByRole("button",{name:"＋ 报奖",exact:true}).click();
   await page.getByText("全部工作记录",{exact:false}).first().click();
   await page.getByRole("checkbox",{name:/辅助目标/}).uncheck();
   assert.equal(await page.getByRole("checkbox",{name:/年度目标/}).isChecked(),true);
   await page.getByRole("button",{name:"生成初稿"}).click();
   await page.getByText("初稿待确认",{exact:true}).waitFor();
   assert.deepEqual(generated.at(-1).goals,["stable-id"]);assert.equal(generated.at(-1).mode,"award");
   await page.getByRole("button",{name:"全屏阅读"}).click();
   assert.equal(await page.getByRole("complementary",{name:"历史存档"}).count(),0);
   await page.getByRole("button",{name:"退出全屏"}).click();
   await page.getByRole("button",{name:"确认保存"}).click();
   await page.getByText("已保存",{exact:true}).waitFor();assert.equal(saved.length,1);
   assert.match(saved[0].content,/报奖词/);assert.equal(saved[0].jobId,"verified-fixture-job");
   await page.getByRole("button",{name:"编辑",exact:true}).click();
   await page.getByRole("button",{name:"保存修改"}).click();
   await page.getByText("已保存",{exact:true}).waitFor();
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
   // Actual chunked network response (not route.fulfill buffered body) must show preview before request ends.
   await page.getByRole("button",{name:"＋ 绩效",exact:true}).click();
   streamCase="cancel";
   await page.getByRole("button",{name:"生成初稿"}).click();
   const preview=page.getByRole("region",{name:"未核验实时预览"});
   await preview.getByText("实时部分第一段。",{exact:true}).waitFor();
   assert.equal(await preview.getByText("未核验 · 不可归档").count(),1);
   assert.equal(await page.getByRole("button",{name:"确认保存",exact:true}).count(),0);
   await page.getByRole("button",{name:"停止生成"}).click();
   await page.getByRole("alert").filter({hasText:"已停止生成"}).waitFor();
   assert.equal(await preview.getByText("实时部分第一段。",{exact:true}).count(),1);
   assert.equal(saved.length,1);
   streamCase="reject";
   await page.getByRole("button",{name:"继续生成"}).click();
   await preview.getByText("续写后待核验正文。",{exact:true}).waitFor();
   await page.getByRole("alert").filter({hasText:"证据校验失败"}).waitFor();
   assert.equal(generated.at(-1).resumeJob,"stream-job-1");
   assert.equal(await page.getByRole("button",{name:"确认保存",exact:true}).count(),0);
   streamCase="success";
   await page.getByRole("button",{name:"继续生成"}).click();
   await preview.getByText("核验前完整正文。",{exact:true}).waitFor();
   assert.equal(await page.getByRole("button",{name:"确认保存",exact:true}).count(),0);
   await page.getByText("初稿待确认",{exact:true}).waitFor();
   assert.equal(await preview.count(),0);assert.equal(generated.at(-1).resumeJob,"stream-job-1");
   assert.equal(await page.getByRole("button",{name:"确认保存",exact:true}).count(),1);
   assert.equal(saved.length,1);
   // Rewriting a verified draft must retain the existing editor when a new preview fails.
   await page.getByRole("button",{name:"调整范围"}).click();
   streamCase="reject";
   await page.getByRole("button",{name:"让 AI 重写"}).click();
   await preview.getByText("续写后待核验正文。",{exact:true}).waitFor();
   await page.getByRole("alert").filter({hasText:"证据校验失败"}).waitFor();
   await page.getByText("原初稿待确认",{exact:true}).waitFor();
   assert.equal(await page.getByRole("button",{name:"确认保存",exact:true}).count(),1);
   await page.getByRole("button",{name:"复制正文",exact:true}).click();
   assert.equal(await page.evaluate(()=>window.__copied),"已核验完整正文。");
   assert.equal(saved.length,1);
   streamCase=null;
   await page.goto("http://127.0.0.1:"+server.address().port+"/timeline");
   await page.getByRole("button",{name:"＋ 日记",exact:true}).waitFor();
   await page.getByRole("button",{name:"＋ 随想",exact:true}).waitFor();
   assert.equal(await page.getByRole("button",{name:"＋ 绩效",exact:true}).count(),0);
   await openArchive();const lifeArchive=page.getByRole("complementary",{name:"历史存档"});const lifeSearch=lifeArchive.getByRole("searchbox",{name:"搜索存档"});
   await lifeSearch.fill("同覆盖结束");await lifeArchive.getByText("同覆盖结束日",{exact:true}).waitFor();assert.deepEqual(await lifeArchive.locator("button").filter({hasText:/同覆盖结束/}).allTextContents().then(xs=>xs.map(x=>x.match(/同覆盖结束[年月碎片日]+/)[0])),["同覆盖结束年","同覆盖结束月","同覆盖结束碎片","同覆盖结束日"]);
   await lifeSearch.fill("同周十二月");await lifeArchive.getByText("同周十二月日记",{exact:true}).waitFor();assert.deepEqual(await lifeArchive.locator("button").filter({hasText:/同周十二月/}).allTextContents().then(xs=>xs.map(x=>x.match(/同周十二月(?:日记)?/)[0])),["同周十二月","同周十二月日记"]);
   assert.deepEqual(errors,[]);await page.close();console.log("PASS "+width+"px timeline end-date sort, history formatting/copy, all-goals scope, retry and archive, chunked streaming/cancel/resume and verified draft preservation");
  }
 }finally{await browser?.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
