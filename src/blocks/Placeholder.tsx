import type { BlockProps } from '../editor/types';

/** Temporary placeholder used by block modules that are not built yet. */
export function Placeholder({ block }: BlockProps) {
  return <div className="placeholder-block small muted">{block.type} block</div>;
}
