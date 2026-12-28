// Deliberately no vault or database access: immutable application-owned snapshot.
import { readFileSync } from 'node:fs';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
const input = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const server = new McpServer({name:'workasis-history',version:'1.0.0'});
server.registerTool('read_history', {
  description: 'Read the immutable source journal entries from this specific review period and domain. Dates are inclusive and cannot expand the scope.',
  inputSchema: {from:z.string().regex(/^\d{4}-\d{2}-\d{2}$/),to:z.string().regex(/^\d{4}-\d{2}-\d{2}$/),offset:z.number().int().nonnegative().optional()},
}, ({from,to,offset=0}) => {
  if (from < input.from || to > input.to || from > to) return {isError:true,content:[{type:'text',text:'Outside the authorised review scope'}]};
  const rows = input.notes.filter(row => row.date >= from && row.date <= to);
  if (offset>rows.length) return {isError:true,content:[{type:'text',text:'Invalid page offset'}]};
  const page=[]; let bytes=0;
  for(const row of rows.slice(offset)){
    if(row.text.length>40000) return {isError:true,content:[{type:'text',text:'Journal entry exceeds supported size; request a smaller source or use manual review'}]};
    bytes+=row.text.length;
    if(bytes>40000||page.length>=30) break;
    page.push(row);
  }
  const next=offset+page.length;
  return {content:[{type:'text',text:JSON.stringify({domain:input.domain,from,to,notes:page,complete:next===rows.length,...(next<rows.length?{nextOffset:next}:{})})}]};
});
await server.connect(new StdioServerTransport());
