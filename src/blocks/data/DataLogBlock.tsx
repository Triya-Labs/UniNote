import { useEffect, useRef, useState } from 'react';
import { Timer, Plus, Play, Square } from 'lucide-react';
import type { BlockProps } from '../../editor/types';
import type { DataLogData } from '../../types';
import { Grid, type GridHandle } from './Grid';
import { TableHead, DataTools } from './TableBlock';
import { timeSeconds, nowHMS } from './model';
import { pad } from '../../util/dates';
import './data.css';

function fmtElapsed(s: number) {
  if (!Number.isFinite(s) || s < 0) return '—';
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = Math.floor(s % 60);
  return h ? `${h}:${pad(m)}:${pad(sec)}` : `${m}:${pad(sec)}`;
}

/** Seconds between the first stamped row and the last (or now while recording). Handles midnight roll-over. */
function elapsed(d: DataLogData, running: boolean): number {
  const tc = d.columns[0]?.type === 'time' ? d.columns[0].id : null;
  if (!tc) return NaN;
  const ts = d.rows.map((r) => timeSeconds(r.cells[tc] ?? '')).filter(Number.isFinite);
  if (!ts.length) return NaN;
  let total = 0, prev = ts[0];
  const seq = running ? [...ts.slice(1), timeSeconds(nowHMS())] : ts.slice(1);
  for (const t of seq) { let dt = t - prev; if (dt < -43200) dt += 86400; if (dt > 0) total += dt; prev = t; }
  return total;
}

export function DataLogBlock({ block, page, editable, update, focus, clearFocus, ctx }: BlockProps<DataLogData>) {
  const d = block.data;
  const grid = useRef<GridHandle>(null);
  const isStatic = !!(ctx.print || ctx.embedded);
  const running = !!d.running && editable && !isStatic;
  const [, tick] = useState(0);

  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => tick((x) => x + 1), 1000);
    return () => clearInterval(t);
  }, [running]);

  useEffect(() => {
    if (focus == null) return;
    if (d.rows.length) grid.current?.focus();
    else (document.querySelector(`[data-block="${block.id}"] .dl-record`) as HTMLElement | null)?.focus();
    clearFocus();
  }, [focus]); // eslint-disable-line react-hooks/exhaustive-deps

  const n = d.rows.length;
  const el = elapsed(d, running);

  return (
    <div className={'dt dt-log' + (running ? ' running' : '') + (isStatic ? ' static' : '')}>
      <TableHead
        data={d}
        update={update as any}
        editable={editable && !isStatic}
        kind="Data log"
        icon={<Timer size={14} />}
        tools={!isStatic && <DataTools data={d} update={update as any} editable={editable} />}
      />
      <div className="dl-status" aria-live="polite">
        {!isStatic && editable ? (
          <button
            className={'dl-rec-toggle' + (running ? ' on' : '')}
            onClick={() => update(running ? { running: false } : { running: true, startedAt: Date.now() })}
            aria-pressed={running}
            title={running ? 'Stop recording' : 'Start recording'}
          >
            {running ? <><span className="dl-dot" aria-hidden /> Recording <Square size={11} className="dl-stop" /></> : <><Play size={11} /> Stopped — start</>}
          </button>
        ) : (
          <span className="dl-rec-toggle static">{d.running ? 'Recording' : 'Stopped'}</span>
        )}
        <span className="dl-stat"><b className="tnum">{n}</b> {n === 1 ? 'reading' : 'readings'}</span>
        {Number.isFinite(el) && <span className="dl-stat">elapsed <b className="tnum">{fmtElapsed(el)}</b></span>}
      </div>
      <Grid ref={grid} data={d} editable={editable} isStatic={isStatic} update={update as any} mode="datalog" sigFigs={page.sigFigs} />
      {editable && !isStatic && (
        <div className="dl-actions">
          <button className="btn primary dl-record" onClick={() => grid.current?.record()}>
            <Plus size={16} strokeWidth={2.4} /> Record reading
          </button>
          <span className="dl-hint xs muted">Time stamps itself · <span className="kbd">Tab</span> moves across · <span className="kbd">Enter</span> on the last cell records the next</span>
        </div>
      )}
    </div>
  );
}
