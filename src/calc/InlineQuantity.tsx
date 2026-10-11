/** Renders {{name}} inside text with the current value from the page's calculations. (Stub — calc module replaces.) */
export function InlineQuantity({ expr }: { expr: string; pageId?: string }) {
  return <span className="chip mono">{expr}</span>;
}
