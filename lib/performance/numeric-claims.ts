/**
 * Canonical *lexical* numeric claims for exact source-membership validation.
 * This is not arithmetic, unit conversion, logical inference or metric-scope
 * entailment. Unknown/ambiguous spellings remain conservative separate tokens.
 * In particular equality, strict/inclusive bounds, approximate values, signs,
 * precision, postfix magnitude qualifiers and range endpoints stay distinct.
 */
const QUALIFIER:Record<string,string>={
 "<":"<","小于":"<","低于":"<","少于":"<","不足":"<","不到":"<","不满":"<",
 "<=":"≤","≤":"≤","小于等于":"≤","低于或等于":"≤","不超过":"≤","不大于":"≤","至多":"≤","最多":"≤",
 ">":">","大于":">","高于":">","多于":">","超过":">","超出":">",
 ">=":"≥","≥":"≥","大于等于":"≥","高于或等于":"≥","不低于":"≥","不少于":"≥","不小于":"≥","至少":"≥",
 "≈":"~","~":"~","约":"~","大约":"~","约为":"~","约等于":"~",
 "将近":"near","接近":"near","近":"near",
 "并非":"!","不是":"!","非":"!","!=":"≠","<>":"≠","≠":"≠","不等于":"≠","并不等于":"≠",
};
const SUFFIX:Record<string,string>={"左右":"~","及以上":"≥","以上":"≥","及以下":"≤","以下":"≤","以内":"≤","之内":"≤","内":"≤"};
const UNIT:Record<string,string>={
 秒:"s",s:"s",毫秒:"ms",ms:"ms",微秒:"μs","μs":"μs",纳秒:"ns",ns:"ns",
 分钟:"min",min:"min",小时:"h",h:"h",
 sec:"s",secs:"s",second:"s",seconds:"s",msec:"ms",millisecond:"ms",milliseconds:"ms",
 公里:"km",千米:"km",km:"km",米:"m",m:"m",厘米:"cm",cm:"cm",毫米:"mm",mm:"mm",纳米:"nm",nm:"nm",
};
const units=[
 "毫秒","微秒","纳秒","秒","分钟","小时","天","周","个月","月","年","日","季度",
 "人月","人天","人周","%","‰","GB","MB","KB","TB","B","ms","μs","ns","min","s","h",
 "公里","千米","米","厘米","毫米","纳米","km","m","cm","mm","nm",
 "sec","secs","second","seconds","msec","millisecond","milliseconds",
 "Hz","kHz","MHz","GHz","bps","kbps","Mbps","Gbps","Tbps","bit","byte","kg","g","℃","°C","V","A","W","kW",
 ...["","千","万","亿"].flatMap(m=>["元","人","项","条","个","次","份","套","行"].map(u=>m+u)),
 "万","亿","千","倍",
];
const esc=(s:string)=>s.replace(/[.*+?^${}()|[\]\\]/g,"\\$&");
const alternatives=(a:string[])=>[...new Set(a)].sort((x,y)=>y.length-x.length).map(esc).join("|");
// "节约" etc. contain 约 as a verb morpheme, not the number qualifier.
const approx="(?<![节签履违订赴爽制])约(?:等于|为)?";
const qual="(?:"+alternatives(Object.keys(QUALIFIER).filter(x=>!["约","约等于","约为"].includes(x)))+"|"+approx+")";
const post="(?:\\+(?![ \\t]*\\d)|多|余)";
const SP="[ \\t]*";
// Chinese unit tokens may be immediately followed by another number (2年3月);
// the boundary guard belongs only to Latin/symbolic abbreviations.
const nonLatin=alternatives(units.filter(u=>!/[A-Za-z]/.test(u)));
const latin=alternatives(units.filter(u=>/[A-Za-z]/.test(u)));
const known="(?:"+nonLatin+"|(?:"+latin+")(?![a-zA-Z0-9_]))";
const unitExpr=known+"(?:/"+known+")?";
// A magnitude qualifier may be written inside the compound unit: 千余人,
// 万多行, 亿余元. The final counted unit is essential and must not disappear.
const counted=alternatives(["元","人","项","条","个","次","份","套","行"]);
const qualifiedMagnitude="(?<magnitude>千|万|亿)"+SP+"(?<midPost>"+post+")"+SP+"(?<magnitudeUnit>"+counted+")";

const num="(?:\\d{1,3}(?:,\\d{3})+|\\d+)(?:\\.\\d+)?(?:[eE][+-]?\\d+)?";
const amountSource=
 "(?<prefix>(?:"+qual+SP+"){0,3})"+
 "(?:(?<sign>\\+/-|±|[+-])"+SP+")?"+
 "(?<number>"+num+")"+
 "(?<post1>"+post+")?"+
 "(?:(?:"+SP+qualifiedMagnitude+")|(?:"+SP+"(?<unit>"+unitExpr+"))|(?<unknownUnit>[A-Za-z][A-Za-z0-9_]*))?"+
 "(?<post2>"+post+")?"+
 "(?:"+SP+"(?<suffix>"+alternatives(Object.keys(SUFFIX))+"))?";
const prefixRE=new RegExp(qual,"gu");
type Claim={start:number;end:number;prefix:string;sign:string;number:string;unit:string;post:string;value:string;range?:true};
function render(c:Pick<Claim,"prefix"|"sign"|"number"|"unit"|"post">){return c.prefix+c.sign+c.number+c.post+c.unit;}
function qualifier(prefix:string,suffix:string){
 const p=Array.from(prefix.matchAll(prefixRE),m=>QUALIFIER[m[0]]??m[0]);
 const end=SUFFIX[suffix];if(end&&!p.includes(end))p.push(end);
 // Duplicate identical qualifiers are redundant, contradictory combinations
 // stay distinguishable instead of being collapsed to a chosen bound.
 return [...new Set(p)].join("");
}
function claimOf(m:RegExpMatchArray):Claim{
 const g=m.groups!;
 const c:Claim={start:m.index!,end:m.index!+m[0].length,
  prefix:qualifier(g.prefix??"",g.suffix??""),sign:g.sign==="+/-"?"±":g.sign??"",
  number:g.number.replaceAll(",",""),unit:(g.magnitude?g.magnitude+g.magnitudeUnit:(g.unit??g.unknownUnit??"")).split("/").map(u=>UNIT[u]??u).join("/"),
  post:[g.post1,g.midPost,g.post2].filter(Boolean).join(""),value:""};
 c.value=render(c);return c;
}
/** Return normalized quantities and bare technical numbers, in source order. */
export function numericClaims(text:string):string[]{
 const s=text.normalize("NFKC").replace(/−/g,"-");
 const out:Claim[]=[];
 for(const m of s.matchAll(new RegExp(amountSource,"gu"))){
  const c=claimOf(m);const prev=out.at(-1);
  if(prev){
   const between=s.slice(prev.end,c.start);
   const gap=between.trim();
   // A range marker is not an approximation or negative sign on the second
   // endpoint. Join the full expression, so its endpoint cannot stand alone
   // as an exact citation. Keep technical bare hyphen chains conservative.
   const inlineTilde=gap===""&&m.groups?.prefix?.trim()==="~";
   const inlineHyphen=gap===""&&c.prefix===""&&c.sign==="-"&&m[0].trimStart().startsWith("-");
   const inlineCompound=gap===""&&c.prefix===""&&(c.sign==="±"||c.sign==="+");
   const separateCompound=/^(?:[/：:×*÷])$/.test(gap);
   const separate=/^(?:~|至|到|[-–—])$/.test(gap);
   if(inlineTilde||inlineHyphen||separate||inlineCompound||separateCompound){
    const marker=inlineCompound?c.sign:separateCompound?gap:inlineHyphen||/^[-–—]$/.test(gap)?"-":"~";
    if(inlineTilde)c.prefix="";
    if(inlineHyphen||inlineCompound)c.sign="";
    c.value=render(c);
    // Hyphen vs wave/word markers are retained; "-" can also be part of
    // a date, version or other technical identifier.
    prev.value+=marker+c.value;prev.end=c.end;prev.range=true;continue;
   }
  }
  out.push(c);
 }
 return out.map(c=>c.value);
}
