import { t } from './store';
import { toast } from './toast';

export async function exportSession(key: string, to: 'file' | 'clipboard'): Promise<void> {
  const result = await window.lora.exportSession(key, to);
  if (result === 'saved') toast(t('export.saved'));
  else if (result === 'copied') toast(t('export.copied'));
  else if (result === 'failed') toast(t('export.failed'));
}
