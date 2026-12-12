import { tool } from '@langchain/core/tools';
import { z } from 'zod';
import type { Emit, NativeTool } from './contracts.ts';

const aliases: Record<string, string> = {
  read_items: '读取 资料 文本 内容 通用 阅读', read_document: '文档 原文 精确 正文 word docx',
  inspect_document: '文档 格式 检查 结构 word docx', read_presentation: '演示 幻灯 备注 ppt pptx',
  inspect_presentation: '演示 幻灯 检查 结构 ppt pptx', read_image: '图片 截图 图像 照片',
  read_spreadsheet: '表格 数据 单元格 公式 工作簿 excel xlsx csv', read_clips: '片段 摘录 剪藏',
  calculate: '计算 算术', list_mcp_tools: '外部 服务 插件', search_library: '搜索 资料 检索',
  replace_document_text: '替换 修改 正文 文档', update_plan: '计划 规划', load_skill: '技能'
};

// The host supplies an already permission-filtered catalogue. Search only changes which
// schemas the model sees. It cannot execute a tool or mutate that catalogue.
export function toolDiscovery(tools: NativeTool[], deferred: string[], emit: Emit) {
  const catalog = tools.map(({function: f}) => ({
    name: f.name, description: f.description.slice(0, 200),
    index: [f.name, aliases[f.name] || '', f.description].join(' ').toLowerCase()
  }));
  const hidden = new Set(catalog.filter(row => deferred.includes(row.name)).map(row => row.name));
  // Reveal only readers already granted by this task. The regular host still validates
  // every target. Do not pass a failed call's arguments or file contents to tool search.
  function recover(receipts: Record<string,unknown>[]) {
    const alternatives: Record<string,string[]> = {
      read_document:['read_items'], read_items:['read_document','read_presentation','read_spreadsheet'],
      read_presentation:['read_items'], read_spreadsheet:['read_items'],
      inspect_document:['read_document'], inspect_presentation:['read_presentation']
    };
    const selected = new Set<string>();
    for (const row of receipts) {
      if (row.status!=='failed' || !['validation','source','missing_source','format'].includes(String(row.errorKind))) continue;
      const name=String(row.tool);
      if (!Object.hasOwn(alternatives,name)) continue;
      for (const candidate of alternatives[name]) if (catalog.some(t=>t.name===candidate)) selected.add(candidate);
    }
    const names=[...selected].filter(name=>hidden.delete(name));
    if (names.length) emit({type:'discovery',names});
    return selected.size ? ' For failed reads, choose a compatible reader from '+[...selected].join(', ')+
      ' for the same source only. Reuse a successful host fallback. Metadata cannot prove exact source coverage.' : '';
  }
  const search = tool(async ({query}) => {
    const tokens = new Set(query.toLowerCase().match(/[a-z0-9_]+/g) ?? []);
    for (const match of query.matchAll(/(?=(\p{Script=Han}{2}))/gu)) tokens.add(match[1]);
    const hits = catalog.map(row => {
      let score = 0;
      for (const term of tokens) {
        if (row.name === term) score += 100;
        else if (row.name.includes(term) || aliases[row.name]?.includes(term)) score += 4;
        else if (row.index.includes(term)) score++;
      }
      return { name: row.name, description: row.description, score };
    }).filter(row => row.score).sort((a,b) => b.score-a.score).slice(0,5);
    const names = hits.map(hit => hit.name);
    for (const name of names) hidden.delete(name);
    emit({ type: 'discovery', names });
    return JSON.stringify({ matches: hits, next: hits.length ? 'Use the named tools directly with their schemas. No action has been executed.' : 'Try another keyword or report the missing capability.' });
  }, { name: 'tool_search', description: 'Find available tools by name or a short English or Chinese capability query. Matching schemas become available on the next call.',
    schema: z.object({query:z.string().trim().min(1).max(120)}) });
  const guidance = () => hidden.size ? '\nAdditional scoped tools: ' + [...hidden].join(', ') +
    '. Use tool_search before declaring a capability unavailable or substituting a general tool. Then invoke the appropriate tool directly. For external services use list_mcp_tools when available.' : '';
  return { hidden, search, recover, get guidance(){return guidance();} };
}
