import { h } from './dom';

const INLINE = /(`+)([\s\S]+?)\1|\*\*([\s\S]+?)\*\*|(?<![\w*])\*([^\s*][^*]*?)\*(?![\w*])|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<>)\]]+[^\s<>)\].,;:!?])/g;

/** Bold, code and links. Everything becomes nodes, so nothing in a message can turn into a part of the page. */
function inline(text: string): (Node | string)[] {
  const parts: (Node | string)[] = [];
  let at = 0;
  for (const match of text.matchAll(INLINE)) {
    const [whole, , code, bold, italic, label, target, plain] = match;
    if (match.index > at) parts.push(text.slice(at, match.index));
    at = match.index + whole.length;
    const url = target ?? plain;
    if (code !== undefined) parts.push(h('code', {}, code));
    else if (bold !== undefined) parts.push(h('strong', {}, ...inline(bold)));
    else if (italic !== undefined) parts.push(h('em', {}, ...inline(italic)));
    else if (url) parts.push(h('button', { type: 'button', className: 'link', title: url, onClick: () => window.lora.openExternal(url) }, label ?? url));
  }
  if (at < text.length) parts.push(text.slice(at));
  return parts;
}

const cells = (line: string) => line.trim().replace(/^\||\|$/g, '').split('|').map((cell) => cell.trim());

/** The Markdown that Claude writes, as elements. */
export function markdown(text: string): HTMLElement {
  const root = h('div', { className: 'md' });
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  let paragraph: string[] = [];
  const flush = () => {
    if (paragraph.length) root.append(h('p', {}, ...paragraph.flatMap((line, index) => (index ? [h('br'), ...inline(line)] : inline(line)))));
    paragraph = [];
  };
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]!;
    const fence = /^\s*(```+|~~~+)/.exec(line)?.[1];
    if (fence) {
      flush();
      const code: string[] = [];
      for (index++; index < lines.length && !lines[index]!.trim().startsWith(fence); index++) code.push(lines[index]!);
      root.append(h('pre', {}, h('code', {}, code.join('\n'))));
      continue;
    }
    const heading = /^#{1,6}\s+(.*)/.exec(line)?.[1];
    if (heading) {
      flush();
      root.append(h('h4', {}, ...inline(heading)));
      continue;
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      flush();
      root.append(h('hr'));
      continue;
    }
    if (line.includes('|') && /^[\s|:-]+$/.test(lines[index + 1] ?? '') && lines[index + 1]!.includes('-')) {
      flush();
      const head = cells(line);
      const rows: string[][] = [];
      for (index += 2; index < lines.length && lines[index]!.includes('|'); index++) rows.push(cells(lines[index]!));
      index--;
      root.append(h('div', { className: 'md-table' }, h('table', {}, h('tr', {}, ...head.map((cell) => h('th', {}, ...inline(cell)))), ...rows.map((row) => h('tr', {}, ...row.map((cell) => h('td', {}, ...inline(cell))))))));
      continue;
    }
    const item = /^(\s*)([-*+]|\d+[.)])\s+(.*)/.exec(line);
    if (item) {
      flush();
      const kind = /\d/.test(item[2]!) ? 'ol' : 'ul';
      const list = h(kind);
      if (kind === 'ol') list.setAttribute('start', String(Number.parseInt(item[2]!, 10)));
      for (; index < lines.length; index++) {
        const next = /^(\s*)([-*+]|\d+[.)])\s+(.*)/.exec(lines[index]!);
        if (next) {
          const depth = Math.min(4, Math.floor(next[1]!.length / 2));
          list.append(h('li', { style: depth ? `margin-left:${depth * 18}px` : '' }, ...inline(next[3]!)));
        } else if (/^\s{2,}\S/.test(lines[index]!) && list.lastElementChild) list.lastElementChild.append(' ', ...inline(lines[index]!.trim()));
        else break;
      }
      index--;
      root.append(list);
      continue;
    }
    if (/^\s*>/.test(line)) {
      flush();
      const quote: string[] = [];
      for (; index < lines.length && /^\s*>/.test(lines[index]!); index++) quote.push(lines[index]!.replace(/^\s*>\s?/, ''));
      index--;
      root.append(h('blockquote', {}, ...quote.flatMap((words, place) => (place ? [h('br'), ...inline(words)] : inline(words)))));
      continue;
    }
    if (line.trim()) paragraph.push(line);
    else flush();
  }
  flush();
  return root;
}
