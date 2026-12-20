import type { Language } from '../shared/types';
import en from './en.json';
import tr from './tr.json';

export type MessageKey = keyof typeof en;
export type MessageValues = Record<string, string | number>;

const messages: Record<Language, Record<MessageKey, string>> = { en, tr };

export const languages: { id: Language; name: string }[] = [
  { id: 'en', name: 'English' },
  { id: 'tr', name: 'Türkçe' },
];

export function translate(language: Language, key: MessageKey, values: MessageValues = {}): string {
  const message = messages[language]?.[key] ?? en[key];
  return message.replace(/\{(\w+)\}/g, (placeholder, name: string) => String(values[name] ?? placeholder));
}
