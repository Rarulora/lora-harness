import { isRecord } from '../util/fs';

export interface Tool {
  name: string;
  description: string;
  inputSchema: object;
}

export type RunTool = (name: string, input: Record<string, unknown>) => Promise<string>;

/** Answers one message of the Model Context Protocol. Null for notifications, which get no answer. */
export async function answerMcp(message: Record<string, unknown>, tools: Tool[], run: RunTool): Promise<object | null> {
  const { id, method } = message;
  if (id === undefined || id === null) return null;
  const params = isRecord(message.params) ? message.params : {};
  const reply = (result: object) => ({ jsonrpc: '2.0', id, result });
  switch (method) {
    case 'initialize':
      return reply({ protocolVersion: params.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'lora', version: '1' } });
    case 'ping':
      return reply({});
    case 'tools/list':
      return reply({ tools });
    case 'tools/call': {
      try {
        const text = await run(String(params.name), isRecord(params.arguments) ? params.arguments : {});
        return reply({ content: [{ type: 'text', text }] });
      } catch (error) {
        return reply({ content: [{ type: 'text', text: error instanceof Error ? error.message : String(error) }], isError: true });
      }
    }
    default:
      return { jsonrpc: '2.0', id, error: { code: -32601, message: 'Method not found' } };
  }
}
