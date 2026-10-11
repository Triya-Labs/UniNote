// Standalone SVG for sketch / diagram blocks (for export and print modules).
import { renderToStaticMarkup } from 'react-dom/server';
import type { Block, Page } from '../../types';
import { SketchBlock } from './SketchBlock';
import { DiagramBlock } from './DiagramBlock';
import { resolveVars } from './shared';

/**
 * A self-contained SVG document of a sketch or diagram block (light paper colours, no app CSS needed),
 * or null for other block types. A sketch's background photo is not embedded.
 */
export function inkBlockSvg(block: Block, page: Page): string | null {
  if (block.type !== 'sketch' && block.type !== 'diagram') return null;
  const Comp: any = block.type === 'sketch' ? SketchBlock : DiagramBlock;
  const noop = () => {};
  const html = renderToStaticMarkup(
    <Comp block={block} page={page} editable={false} update={noop} focus={null} clearFocus={noop} ctx={{ index: 0, equationNumbers: new Map(), print: true }} />
  );
  const m = /<svg[\s\S]*<\/svg>/.exec(html);
  if (!m) return null;
  const vb = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(m[0]);
  const w = vb ? vb[1] : '720', h = vb ? vb[2] : '320';
  const svg = resolveVars(m[0]).replace(/^<svg /, `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" `);
  const style = '<style>text{font-family:Inter,system-ui,sans-serif}.ink-hl{opacity:.38}.ink-label,.dg-elabel{paint-order:stroke;stroke:#fffdf8;stroke-width:3px;stroke-linejoin:round}</style>';
  return '<?xml version="1.0" encoding="UTF-8"?>\n' + svg.replace(/^(<svg[^>]*>)/, `$1${style}`);
}
