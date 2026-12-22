import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';
import { isRecord } from '../util/fs';
import { toolDetail } from './tool-detail';
import { promptText } from './transcript';

const TOOL_DETAIL = 200;

export interface ExportLabels {
  title: string;
  /** Lines below the title, such as the folder and the date. */
  facts: string[];
  you: string;
  claude: string;
}

/** The conversation as Markdown: what was typed, what Claude answered, and one line for each tool it used. */
export async function exportMarkdown(path: string, labels: ExportLabels): Promise<string> {
  const blocks = [`# ${labels.title}`, labels.facts.map((fact) => `- ${fact}`).join('\n')];
  let speaker = '';
  const say = (who: string, text: string) => {
    if (who !== speaker) blocks.push(`## ${who}`);
    speaker = who;
    blocks.push(text);
  };
  for await (const raw of createInterface({ input: createReadStream(path, 'utf8'), crlfDelay: Infinity })) {
    if (!raw.includes('"type":"user"') && !raw.includes('"type":"assistant"')) continue;
    let line: unknown;
    try {
      line = JSON.parse(raw);
    } catch {
      continue;
    }
    if (!isRecord(line) || line.isSidechain === true) continue;
    const prompt = promptText(line);
    if (prompt) say(labels.you, prompt);
    if (line.type !== 'assistant' || !isRecord(line.message) || !Array.isArray(line.message.content)) continue;
    for (const part of line.message.content) {
      if (!isRecord(part)) continue;
      if (part.type === 'text' && typeof part.text === 'string' && part.text.trim()) say(labels.claude, part.text.trim());
      if (part.type === 'tool_use') {
        const detail = toolDetail(part.input, TOOL_DETAIL).replace(/\s+/g, ' ').replaceAll('`', "'");
        say(labels.claude, `> **${String(part.name)}**${detail ? ` \`${detail}\`` : ''}`);
      }
    }
  }
  return `${blocks.filter(Boolean).join('\n\n')}\n`;
}
