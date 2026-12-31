/** Preserve every character; split at natural paragraph/newline boundaries wherever possible. */
export function naturalChunks(text:string,limit:number):string[]{
 const parts:string[]=[];let start=0;
 while(start<text.length){let end=Math.min(start+limit,text.length);if(end<text.length){const boundary=text.lastIndexOf("\n\n",end-1);const line=text.lastIndexOf("\n",end-1);if(boundary>=start+Math.floor(limit/3))end=boundary+1;else if(line>=start+Math.floor(limit/3))end=line+1;else if(/[\uD800-\uDBFF]/.test(text[end-1]))end--;}
  parts.push(text.slice(start,end));start=end;
 }return parts;
}
