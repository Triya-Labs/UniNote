// Export / import entry points. (Stub — trail/record module implements fully.)
import type { ID, Page } from '../../types';
import { pageToMarkdown } from '../../editor/markdown';
import { download, slug } from '../../util/misc';
import { setUI, toast } from '../../store';

export function exportPageMarkdown(page: Page) {
  download(slug(page.title) + '.md', pageToMarkdown(page), 'text/markdown');
}

export async function exportPageHtml(page: Page) {
  toast('HTML export coming soon');
  void page;
}

export function printPage(pageId: ID) {
  setUI({ printPageId: pageId });
}

export async function exportVault() {
  toast('Vault export coming soon');
}

export async function importArchive(_file: File) {
  toast('Import coming soon');
}
