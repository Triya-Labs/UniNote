import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  Settings, SlidersHorizontal, Palette, PenTool, Archive, HardDrive, RefreshCw, KeyRound, Library as Vaults, Info, AlertOctagon,
  Download, Upload, CheckCircle2, AlertTriangle, ShieldCheck, Shield, CloudOff, Cloud, Loader2, Split, QrCode, Lock,
  Keyboard, Check, Plus, ArrowLeftRight, Trash2, FlaskConical
} from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import {
  useStore, useSettings, updateSettings, requestPersist, refreshStorage, toast, setUI, vaultNotebooks, createVault,
  switchVault, vault as currentVault
} from '../../store';
import { db } from '../../db';
import { exportVault, importArchive, importAny, pickAndImportReview, pickFile } from '../export';
import { renameVault } from '../../store';
import { ask, confirmDialog } from '../../ui/Dialogs';
import { fmtBytes } from '../../util/misc';
import { longDate, relTime } from '../../util/dates';
import { uid } from '../../util/id';
import type { ID, PaperStyle, ThemeName } from '../../types';
import { LOCK_AFTER_KEY, readLockAfter } from './LockScreen';
import './settings.css';

const SECTIONS: { id: string; label: string; icon: any }[] = [
  { id: 'general', label: 'General', icon: SlidersHorizontal },
  { id: 'appearance', label: 'Appearance', icon: Palette },
  { id: 'pen', label: 'Pen', icon: PenTool },
  { id: 'backup', label: 'Backup & export', icon: Archive },
  { id: 'storage', label: 'Storage', icon: HardDrive },
  { id: 'sync', label: 'Sync', icon: RefreshCw },
  { id: 'lock', label: 'App lock', icon: KeyRound },
  { id: 'vaults', label: 'Vaults', icon: Vaults },
  { id: 'about', label: 'About', icon: Info },
  { id: 'danger', label: 'Danger zone', icon: AlertOctagon }
];

export function SettingsView() {
  const [active, setActive] = useState('general');
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const root = scrollRef.current;
    if (!root) return;
    let raf = 0;
    const onScroll = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const top = root.getBoundingClientRect().top + 140;
        let cur = SECTIONS[0].id;
        root.querySelectorAll<HTMLElement>('.set-section').forEach((sec) => { if (sec.getBoundingClientRect().top <= top) cur = sec.id.replace('set-', ''); });
        if (root.scrollTop + root.clientHeight >= root.scrollHeight - 4) cur = SECTIONS[SECTIONS.length - 1].id;
        setActive(cur);
      });
    };
    root.addEventListener('scroll', onScroll, { passive: true });
    return () => { root.removeEventListener('scroll', onScroll); cancelAnimationFrame(raf); };
  }, []);

  const jump = (id: string) => {
    setActive(id);
    document.getElementById('set-' + id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <div className="view set-view" ref={scrollRef}>
      <div className="view-head">
        <span className="vw-ico"><Settings size={22} /></span>
        <div className="grow">
          <h1>Settings</h1>
          <p className="small muted vw-lede">Everything here is stored on this device, in this vault. No account, nothing sent anywhere.</p>
        </div>
      </div>
      <div className="set-layout">
        <nav className="set-index" aria-label="Settings sections">
          {SECTIONS.map((s) => {
            const Icon = s.icon;
            return (
              <button key={s.id} className={'set-index-item' + (active === s.id ? ' active' : '') + (s.id === 'danger' ? ' danger' : '')} onClick={() => jump(s.id)}>
                <Icon size={15} /> <span>{s.label}</span>
              </button>
            );
          })}
        </nav>
        <div className="set-body">
          <General />
          <Appearance />
          <Pen />
          <Backup />
          <Storage />
          <Sync />
          <AppLock />
          <VaultsSection />
          <About />
          <Danger />
        </div>
      </div>
    </div>
  );
}

function Section({ id, title, icon, lede, children, tone }: { id: string; title: string; icon: any; lede?: ReactNode; children: ReactNode; tone?: string }) {
  const Icon = icon;
  return (
    <section id={'set-' + id} className={'set-section' + (tone ? ' ' + tone : '')} aria-labelledby={'set-h-' + id}>
      <h2 id={'set-h-' + id}><Icon size={17} /> {title}</h2>
      {lede && <p className="small muted set-lede">{lede}</p>}
      <div className="set-card card">{children}</div>
    </section>
  );
}

function Row({ label, hint, children, stack }: { label: ReactNode; hint?: ReactNode; children: ReactNode; stack?: boolean }) {
  return (
    <div className={'set-row' + (stack ? ' stack' : '')}>
      <div className="set-row-l">
        <div className="set-row-label">{label}</div>
        {hint && <div className="xs muted set-row-hint">{hint}</div>}
      </div>
      <div className="set-row-c">{children}</div>
    </div>
  );
}

function Switch({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return <button className="switch" role="switch" aria-checked={on} aria-label={label} onClick={() => onChange(!on)} />;
}

// ------------------------------------------------------------------ General

const PAPERS: [PaperStyle, string][] = [['blank', 'Blank'], ['ruled', 'Ruled'], ['grid', '5 mm grid'], ['engineering', 'Engineering pad'], ['isometric', 'Isometric'], ['dot', 'Dot']];

function General() {
  const st = useSettings();
  const [author, setAuthor] = useState(st.author);
  useEffect(() => setAuthor(st.author), [st.author]);
  return (
    <Section id="general" title="General" icon={SlidersHorizontal}>
      <Row label="Your name" hint="Used on time stamps, ticks, sign-offs, status changes and history.">
        <input className="input set-input" value={author} onChange={(e) => setAuthor(e.target.value)} onBlur={() => { const v = author.trim() || 'Me'; if (v !== st.author) { updateSettings({ author: v }); toast('Name updated'); } }} onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} />
      </Row>
      <Row label="Default units" hint="New calculations display results in this system. Pages can override it.">
        <div className="seg">
          <button aria-pressed={st.units === 'SI'} onClick={() => updateSettings({ units: 'SI' })}>SI</button>
          <button aria-pressed={st.units === 'US'} onClick={() => updateSettings({ units: 'US' })}>US customary</button>
        </div>
      </Row>
      <Row label="Decimal mark" hint={<>Shown as <span className="tnum mono">{st.decimal === ',' ? '3,14' : '3.14'}</span>. Pasted data is read with this mark, never guessed.</>}>
        <div className="seg">
          <button aria-pressed={st.decimal === '.'} onClick={() => updateSettings({ decimal: '.' })}>Point 3.14</button>
          <button aria-pressed={st.decimal === ','} onClick={() => updateSettings({ decimal: ',' })}>Comma 3,14</button>
        </div>
      </Row>
      <Row label="Significant figures" hint="Default precision for calculated results.">
        <div className="set-stepper">
          <button className="btn icon sm outline" onClick={() => updateSettings({ sigFigs: Math.max(2, st.sigFigs - 1) })} aria-label="Fewer">−</button>
          <span className="tnum set-stepper-v">{st.sigFigs}</span>
          <button className="btn icon sm outline" onClick={() => updateSettings({ sigFigs: Math.min(8, st.sigFigs + 1) })} aria-label="More">+</button>
          <span className="xs muted tnum mono">π × 10 = {(Math.PI * 10).toPrecision(st.sigFigs).replace('.', st.decimal)}</span>
        </div>
      </Row>
      <Row label="Default paper" hint="For new pages. Each page can choose its own." stack>
        <div className="set-papers">
          {PAPERS.map(([id, l]) => (
            <button key={id} className={'set-paper' + (st.paper === id ? ' sel' : '')} aria-pressed={st.paper === id} onClick={() => updateSettings({ paper: id })}>
              <span className={'set-paper-sw paper-' + id} />
              <span className="xs">{l}</span>
            </button>
          ))}
        </div>
      </Row>
    </Section>
  );
}

// ------------------------------------------------------------------ Appearance

const THEMES: { id: ThemeName; name: string; blurb: string }[] = [
  { id: 'paper', name: 'Paper', blurb: 'Calm, warm, for the desk' },
  { id: 'dark', name: 'Dark', blurb: 'Low glare for control rooms and night shifts' },
  { id: 'sunlight', name: 'Sunlight', blurb: 'Pure black on white, heavier lines, for outdoors' }
];

function Appearance() {
  const st = useSettings();
  return (
    <Section id="appearance" title="Appearance" icon={Palette}>
      <Row label="Theme" stack>
        <div className="set-themes">
          {THEMES.map((t) => (
            <button key={t.id} className={'set-theme' + (st.theme === t.id ? ' sel' : '')} aria-pressed={st.theme === t.id} onClick={() => updateSettings({ theme: t.id })}>
              <span className="set-theme-pv" data-theme={t.id}>
                <span className="tp-bar"><i /><i /><i /></span>
                <span className="tp-page">
                  <span className="tp-h" />
                  <span className="tp-l" style={{ width: '82%' }} />
                  <span className="tp-l" style={{ width: '64%' }} />
                  <span className="tp-calc"><b>δ</b> = 2.91 mm <em>OK</em></span>
                  <span className="tp-callout">Assumption</span>
                </span>
              </span>
              <span className="set-theme-t">{st.theme === t.id && <Check size={13} />} {t.name}</span>
              <span className="xs muted">{t.blurb}</span>
            </button>
          ))}
        </div>
      </Row>
      <Row label="Text size" hint="80 % to 200 %. Layout reflows; nothing gets cut off.">
        <div className="set-slider">
          <span className="xs" style={{ fontSize: 11 }}>A</span>
          <input type="range" min={0.8} max={2} step={0.05} value={st.textScale} onChange={(e) => updateSettings({ textScale: Number(e.target.value) })} aria-label="Text size" />
          <span style={{ fontSize: 18 }}>A</span>
          <span className="tnum set-slider-v">{Math.round(st.textScale * 100)} %</span>
          {st.textScale !== 1 && <button className="btn sm" onClick={() => updateSettings({ textScale: 1 })}>Reset</button>}
        </div>
      </Row>
      <Row label="Reduce motion" hint="Turns off animations and smooth scrolling.">
        <Switch on={st.reduceMotion} onChange={(v) => updateSettings({ reduceMotion: v })} label="Reduce motion" />
      </Row>
      <Row label={<>Field mode {st.fieldMode && <span className="chip accent">On</span>}</>} hint="Enlarges every control for gloved or wet hands, moves actions to the bottom half of the screen, and keeps the screen awake.">
        <Switch on={st.fieldMode} onChange={(v) => updateSettings({ fieldMode: v })} label="Field mode" />
      </Row>
    </Section>
  );
}

// ------------------------------------------------------------------ Pen

function Pen() {
  const st = useSettings();
  return (
    <Section id="pen" title="Pen" icon={PenTool}>
      <Row label="Palette dock" hint="Which edge the floating pen palette docks to — left for left-handed use.">
        <div className="seg">
          <button aria-pressed={st.dock === 'left'} onClick={() => updateSettings({ dock: 'left' })}>Left</button>
          <button aria-pressed={st.dock === 'right'} onClick={() => updateSettings({ dock: 'right' })}>Right</button>
        </div>
      </Row>
      <Row label="Pen and touch" hint="Pen draws, finger scrolls and zooms; the palm is ignored. Double-tap with a finger undoes the last stroke.">
        <span className="xs muted">Automatic</span>
      </Row>
    </Section>
  );
}

// ------------------------------------------------------------------ Backup

function Backup() {
  const st = useSettings();
  const [busy, setBusy] = useState<'' | 'export' | 'import'>('');
  const fileRef = useRef<HTMLInputElement>(null);
  const due = st.backupIntervalDays > 0 && (!st.lastBackupAt || Date.now() - st.lastBackupAt > st.backupIntervalDays * 864e5);
  return (
    <Section id="backup" title="Backup & export" icon={Archive} lede="One archive holds the whole vault: pages as readable text files, attachments as their original files, sources and history. Restoring it on a new device brings everything back.">
      <Row label="Last backup" hint={st.lastBackupAt ? `${longDate(st.lastBackupAt)} · ${relTime(st.lastBackupAt)}` : 'This vault has never been backed up.'}>
        {due ? <span className="chip amber"><AlertTriangle size={11} /> Due</span> : <span className="chip green"><CheckCircle2 size={11} /> Up to date</span>}
      </Row>
      <div className="set-actions">
        <button className="btn primary" disabled={!!busy} onClick={async () => { setBusy('export'); try { await exportVault(); } finally { setBusy(''); } }}>
          {busy === 'export' ? <Loader2 size={15} className="spin" /> : <Download size={15} />} Export vault now
        </button>
        <button className="btn outline" disabled={!!busy} onClick={() => fileRef.current?.click()}>
          {busy === 'import' ? <Loader2 size={15} className="spin" /> : <Upload size={15} />} Import / restore archive…
        </button>
        <input ref={fileRef} type="file" hidden accept=".zip,.uninote,application/zip" onChange={async (e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (!f) return;
          const ok = await confirmDialog({ title: 'Restore this archive?', message: `“${f.name}” (${fmtBytes(f.size)}) will be imported. Existing notes are kept; restored items are added alongside them.`, confirm: 'Restore' });
          if (!ok) return;
          setBusy('import');
          try { await importArchive(f); } finally { setBusy(''); }
        }} />
      </div>
      <div className="set-actions">
        <button className="btn outline" onClick={async () => { const f = await pickFile('.md,.markdown,.txt,.zip,text/markdown,text/plain'); if (f?.[0]) await importAny(f[0]); }}>
          <Upload size={15} /> Import Markdown / text…
        </button>
        <button className="btn outline" onClick={() => pickAndImportReview()}>
          <Upload size={15} /> Import review file…
        </button>
      </div>
      <Row label="Remind me to back up">
        <select className="select set-input" value={st.backupIntervalDays} onChange={(e) => updateSettings({ backupIntervalDays: Number(e.target.value) })}>
          <option value={1}>Every day</option>
          <option value={3}>Every 3 days</option>
          <option value={7}>Every week</option>
          <option value={14}>Every 2 weeks</option>
          <option value={30}>Every month</option>
          <option value={0}>Never</option>
        </select>
      </Row>
    </Section>
  );
}

// ------------------------------------------------------------------ Storage

function fileIdsOf(blocks: any[]): ID[] {
  const out: ID[] = [];
  for (const b of blocks) {
    const d = b.data ?? {};
    if (d.fileId) out.push(d.fileId);
    if (Array.isArray(d.fileIds)) out.push(...d.fileIds);
    if (b.type === 'sketch' && d.bg) out.push(d.bg);
  }
  return out;
}

function Storage() {
  const storage = useStore((s) => s.storage);
  const { pages, vaultId } = useStore(useShallow((s) => ({ pages: s.pages, vaultId: s.vaultId })));
  const notebooks = useStore(useShallow((s) => vaultNotebooks(s)));
  const [sizes, setSizes] = useState<Map<ID, number> | null>(null);
  useEffect(() => { refreshStorage(); }, []);
  useEffect(() => {
    let alive = true;
    db.files.where('vaultId').equals(vaultId).toArray().then((fs) => {
      if (!alive) return;
      const size = new Map(fs.map((f) => [f.id, f.size]));
      const m = new Map<ID, number>();
      for (const p of Object.values(pages)) {
        if (p.vaultId !== vaultId || p.trashed) continue;
        const ids = new Set(fileIdsOf(p.blocks));
        let n = 0;
        ids.forEach((id) => { n += size.get(id) ?? 0; });
        m.set(p.notebookId, (m.get(p.notebookId) ?? 0) + n);
      }
      setSizes(m);
    }).catch(() => setSizes(new Map()));
    return () => { alive = false; };
  }, [pages, vaultId]);
  const counts = useMemo(() => {
    const m = new Map<ID, number>();
    for (const p of Object.values(pages)) if (p.vaultId === vaultId && !p.trashed) m.set(p.notebookId, (m.get(p.notebookId) ?? 0) + 1);
    return m;
  }, [pages, vaultId]);
  const pct = storage.quota ? Math.min(100, (storage.usage / storage.quota) * 100) : 0;
  return (
    <Section id="storage" title="Storage" icon={HardDrive} lede="The copy on this device is the real one. Browsers may clear data from sites that are not installed or granted persistent storage.">
      <Row label="Used on this device" hint={storage.quota ? `${fmtBytes(storage.usage)} of about ${fmtBytes(storage.quota)} available to the app` : fmtBytes(storage.usage)} stack>
        <div className="set-meter"><span style={{ width: `${Math.max(pct, 0.6)}%` }} className={pct > 90 ? 'red' : pct > 70 ? 'amber' : ''} /></div>
      </Row>
      <Row label="Persistent storage" hint={storage.persisted ? 'Granted — the browser will not clear this data on its own.' : 'Not granted — install the app or request it, and keep backups.'}>
        {storage.persisted ? (
          <span className="chip green"><ShieldCheck size={12} /> Persisted</span>
        ) : (
          <button className="btn sm outline" onClick={async () => { const ok = await requestPersist(); toast(ok ? 'Persistent storage granted' : 'The browser declined — install the app or back up regularly', { tone: ok ? 'ok' : 'warn' }); }}>
            <Shield size={13} /> Request persistent storage
          </button>
        )}
      </Row>
      <div className="set-sub-h">Per notebook</div>
      <div className="set-table">
        {notebooks.map((n) => (
          <div key={n.id} className="set-tr">
            <span className="grow ellipsis">{n.icon} {n.title}</span>
            <span className="tnum xs muted">{counts.get(n.id) ?? 0} {(counts.get(n.id) ?? 0) === 1 ? 'page' : 'pages'}</span>
            <span className="tnum xs set-tr-size">{sizes ? fmtBytes(sizes.get(n.id) ?? 0) : '…'}</span>
          </div>
        ))}
      </div>
    </Section>
  );
}

// ------------------------------------------------------------------ Sync (prototype preview, nothing is transmitted)

interface SyncPrefs { on: boolean; notebooks: ID[]; token: string; large: Record<ID, 'all' | 'demand'> }
const SYNC_KEY = 'uninote.sync.preview';
function readSync(): SyncPrefs {
  try { const v = JSON.parse(localStorage.getItem(SYNC_KEY) ?? 'null'); if (v) return v; } catch { /* ignore */ }
  return { on: false, notebooks: [], token: '', large: {} };
}
const newToken = () => uid(20).toUpperCase();

const SYNC_STATES = [
  { icon: CheckCircle2, tone: 'green', state: 'Saved on this device', mean: 'Sync is off. Everything is stored locally.', todo: 'Nothing. Consider a backup.' },
  { icon: Cloud, tone: 'green', state: 'Up to date', mean: 'This device and the cloud match.', todo: 'Nothing.' },
  { icon: Loader2, tone: 'amber', state: '12 changes waiting', mean: 'Offline or mid-sync. Changes are safe locally.', todo: 'Nothing. They send when a connection returns.' },
  { icon: Split, tone: 'red', state: 'Needs your decision', mean: 'The same block was changed on two devices.', todo: 'Open the conflict and choose.' },
  { icon: AlertTriangle, tone: 'amber', state: 'Storage at risk', mean: 'The device may clear the app’s data, or space is low.', todo: 'Install the app, free space, or back up now.' }
];

function Sync() {
  const [p, setP] = useState<SyncPrefs>(readSync);
  const notebooks = useStore(useShallow((s) => vaultNotebooks(s)));
  const save = (np: SyncPrefs) => { setP(np); try { localStorage.setItem(SYNC_KEY, JSON.stringify(np)); } catch { /* ignore */ } };
  const turn = (on: boolean) => save({ ...p, on, token: on && !p.token ? newToken() : p.token, notebooks: on && !p.notebooks.length ? notebooks.filter((n) => !n.system).map((n) => n.id) : p.notebooks });
  return (
    <Section id="sync" title="Sync" icon={RefreshCw} lede={<><span className="chip violet"><FlaskConical size={11} /> Prototype preview</span> This section shows how sync will work. In this version nothing is transmitted — every note stays on this device.</>}>
      <Row label="Sync between my devices" hint="Opt-in, per notebook. The cloud is only a courier; turning sync off later leaves full copies on each device.">
        <Switch on={p.on} onChange={turn} label="Sync" />
      </Row>
      {!p.on ? (
        <div className="set-sync-off"><CloudOff size={16} /> <span className="small">Sync is off — the status strip shows <b>Saved on this device</b>.</span></div>
      ) : (
        <div className="set-sync">
          <div className="set-sub-h">Notebooks to include</div>
          <div className="set-nb-list">
            {notebooks.map((n) => {
              const on = p.notebooks.includes(n.id);
              return (
                <div key={n.id} className="set-nb">
                  <label className="set-nb-l">
                    <input type="checkbox" checked={on} onChange={() => save({ ...p, notebooks: on ? p.notebooks.filter((x) => x !== n.id) : [...p.notebooks, n.id] })} />
                    <span className="ellipsis">{n.icon} {n.title}</span>
                  </label>
                  {on && (
                    <select className="select set-nb-sel" value={p.large[n.id] ?? 'all'} onChange={(e) => save({ ...p, large: { ...p.large, [n.id]: e.target.value as 'all' | 'demand' } })} aria-label="Large files">
                      <option value="all">Attachments on every device</option>
                      <option value="demand">Fetch attachments on demand</option>
                    </select>
                  )}
                </div>
              );
            })}
          </div>

          <div className="set-pair">
            <div className="set-qr-wrap">
              <QR token={p.token || 'UNINOTE'} />
              <span className="chip violet set-qr-badge">Placeholder</span>
            </div>
            <div className="set-pair-t">
              <div className="set-sub-h" style={{ marginTop: 0 }}><QrCode size={13} /> Add a second device</div>
              <p className="small" style={{ margin: '0 0 8px' }}>Open UniNote on the other device, choose <b>Settings → Sync → Join</b> and scan this code. No password to type.</p>
              <div className="set-token mono tnum">{(p.token || '').match(/.{1,5}/g)?.join('-')}</div>
              <button className="btn sm" onClick={() => save({ ...p, token: newToken() })}><RefreshCw size={12} /> New pairing code</button>
              <div className="set-warn small"><KeyRound size={15} /> <span><b>You hold the key.</b> Sync contents are unreadable to the service. A lost key cannot be recovered — keep a backup.</span></div>
            </div>
          </div>

          <div className="set-sub-h">What the status strip will show</div>
          <div className="set-states">
            {SYNC_STATES.map((s) => {
              const Icon = s.icon;
              return (
                <div key={s.state} className="set-state">
                  <span className={'st-pill ' + s.tone}><Icon size={13} /> {s.state}</span>
                  <span className="small">{s.mean}</span>
                  <span className="xs muted">{s.todo}</span>
                </div>
              );
            })}
          </div>

          <div className="set-sub-h">Conflicts</div>
          <ul className="set-bullets small">
            <li>Edits to different blocks merge on their own.</li>
            <li>Edits to the same block show both versions side by side; you choose, and the other version stays in History.</li>
            <li>Numbers get extra care: if two devices changed the same quantity, the app always asks — even when the text around it would merge cleanly.</li>
            <li>Nothing is ever resolved silently.</li>
          </ul>
        </div>
      )}
    </Section>
  );
}

/** A real-looking QR-style SVG drawn from a token (placeholder — it encodes nothing). */
function QR({ token }: { token: string }) {
  const n = 29;
  const cells = useMemo(() => {
    let seed = 0;
    for (const c of token) seed = (seed * 31 + c.charCodeAt(0)) >>> 0;
    const rnd = () => { seed ^= seed << 13; seed >>>= 0; seed ^= seed >>> 17; seed ^= seed << 5; seed >>>= 0; return seed / 4294967296; };
    const g: number[][] = Array.from({ length: n }, () => Array(n).fill(-1));
    const finder = (r0: number, c0: number) => {
      for (let r = -1; r <= 7; r++) for (let c = -1; c <= 7; c++) {
        const rr = r0 + r, cc = c0 + c;
        if (rr < 0 || cc < 0 || rr >= n || cc >= n) continue;
        const ring = Math.max(Math.abs(r - 3), Math.abs(c - 3));
        g[rr][cc] = r < 0 || c < 0 || r > 6 || c > 6 ? 0 : ring === 3 || ring <= 1 ? 1 : 0;
      }
    };
    finder(0, 0); finder(0, n - 7); finder(n - 7, 0);
    for (let i = 8; i < n - 8; i++) { g[6][i] = i % 2 ? 0 : 1; g[i][6] = i % 2 ? 0 : 1; }
    for (let r = -2; r <= 2; r++) for (let c = -2; c <= 2; c++) { const ring = Math.max(Math.abs(r), Math.abs(c)); g[22 + r][22 + c] = ring === 1 ? 0 : 1; }
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (g[r][c] < 0) g[r][c] = rnd() < 0.48 ? 1 : 0;
    return g;
  }, [token]);
  let d = '';
  cells.forEach((row, r) => row.forEach((v, c) => { if (v) d += `M${c} ${r}h1v1h-1z`; }));
  return (
    <svg className="set-qr" viewBox={`-2 -2 ${n + 4} ${n + 4}`} role="img" aria-label="Pairing code (placeholder)">
      <rect x={-2} y={-2} width={n + 4} height={n + 4} fill="#fff" rx={1.5} />
      <path d={d} fill="#111" shapeRendering="crispEdges" />
    </svg>
  );
}

// ------------------------------------------------------------------ App lock

function AppLock() {
  const st = useSettings();
  const [pin, setPin] = useState('');
  const [pin2, setPin2] = useState('');
  const [editing, setEditing] = useState(false);
  const [after, setAfterS] = useState(readLockAfter);
  const setAfter = (v: number) => { setAfterS(v); try { localStorage.setItem(LOCK_AFTER_KEY, String(v)); } catch { /* ignore */ } };
  const valid = /^\d{4,8}$/.test(pin) && pin === pin2;
  const verify = async () => {
    if (!st.lockPin) return true;
    const cur = await ask({ title: 'Current PIN', label: 'Enter the current PIN', placeholder: '••••' });
    if (cur == null) return false;
    if (cur !== st.lockPin) { toast('That PIN is not right', { tone: 'err' }); return false; }
    return true;
  };
  return (
    <Section id="lock" title="App lock" icon={KeyRound} lede="An optional PIN for shared or site devices. It is asked for when the app opens and after it has been in the background for a while. It keeps casual eyes out; it does not encrypt the notes on the device.">
      <Row label="PIN" hint={st.lockPin ? 'A PIN is set.' : 'No PIN — the app opens straight to your notes.'}>
        {st.lockPin ? <span className="chip green"><Lock size={11} /> On</span> : <span className="chip">Off</span>}
      </Row>
      {editing ? (
        <form className="set-pin" onSubmit={(e) => { e.preventDefault(); if (!valid) return; updateSettings({ lockPin: pin }); setEditing(false); setPin(''); setPin2(''); toast('PIN set. The app will ask for it when it opens.'); }}>
          <input className="input tnum" type="password" inputMode="numeric" autoComplete="new-password" placeholder="New PIN (4–8 digits)" value={pin} maxLength={8} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} autoFocus />
          <input className="input tnum" type="password" inputMode="numeric" autoComplete="new-password" placeholder="Repeat PIN" value={pin2} maxLength={8} onChange={(e) => setPin2(e.target.value.replace(/\D/g, ''))} />
          <button className="btn primary" disabled={!valid}>Save PIN</button>
          <button type="button" className="btn" onClick={() => { setEditing(false); setPin(''); setPin2(''); }}>Cancel</button>
          {pin2 && pin !== pin2 && <span className="xs" style={{ color: 'var(--red)' }}>The two PINs differ</span>}
        </form>
      ) : (
        <div className="set-actions">
          <button className="btn outline" onClick={async () => { if (await verify()) setEditing(true); }}>{st.lockPin ? 'Change PIN…' : 'Set a PIN…'}</button>
          {st.lockPin && <button className="btn outline" onClick={() => setUI({ locked: true })}><Lock size={14} /> Lock now</button>}
          {st.lockPin && <button className="btn danger" onClick={async () => { if (await verify()) { updateSettings({ lockPin: undefined }); toast('App lock removed'); } }}>Remove PIN</button>}
        </div>
      )}
      <Row label="Lock after" hint="Time in the background before the PIN is asked again.">
        <select className="select set-input" value={after} onChange={(e) => setAfter(Number(e.target.value))} disabled={!st.lockPin}>
          <option value={0}>Immediately</option>
          <option value={1}>1 minute</option>
          <option value={5}>5 minutes</option>
          <option value={15}>15 minutes</option>
          <option value={60}>1 hour</option>
          <option value={-1}>Only when the app opens</option>
        </select>
      </Row>
    </Section>
  );
}

// ------------------------------------------------------------------ Vaults

function VaultsSection() {
  const vaults = useStore((s) => s.vaults);
  const vaultId = useStore((s) => s.vaultId);
  const cur = vaults.find((v) => v.id === vaultId);
  const [name, setName] = useState(cur?.name ?? '');
  useEffect(() => setName(cur?.name ?? ''), [cur?.name]);
  const rename = async () => {
    const v = currentVault();
    const n = name.trim();
    if (!v || !n || n === v.name) return;
    renameVault(n);
    toast(`Vault renamed to “${n}”`);
  };
  return (
    <Section id="vaults" title="Vaults" icon={Vaults} lede="Separate spaces that never mix — for example Work and Personal. Each has its own notebooks, library, settings and backups.">
      <Row label="This vault's name">
        <div className="row">
          <input className="input set-input" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') rename(); }} />
          <button className="btn outline" onClick={rename} disabled={!name.trim() || name.trim() === cur?.name}>Rename</button>
        </div>
      </Row>
      <div className="set-table">
        {vaults.map((v) => (
          <div key={v.id} className="set-tr">
            <span className="vs-logo set-vlogo" aria-hidden>{v.name.slice(0, 1).toUpperCase()}</span>
            <span className="grow ellipsis"><b>{v.name}</b> <span className="xs muted">· since {longDate(v.createdAt)}</span></span>
            {v.id === vaultId ? <span className="chip green"><Check size={11} /> Current</span> : <button className="btn sm outline" onClick={() => switchVault(v.id)}><ArrowLeftRight size={12} /> Switch</button>}
          </div>
        ))}
      </div>
      <div className="set-actions">
        <button className="btn outline" onClick={async () => { const n = await ask({ title: 'New vault', label: 'Name', placeholder: 'Personal' }); if (n?.trim()) createVault(n.trim()); }}><Plus size={14} /> Create vault…</button>
      </div>
    </Section>
  );
}

// ------------------------------------------------------------------ About

function About() {
  return (
    <Section id="about" title="About" icon={Info}>
      <div className="set-about">
        <span className="set-about-logo" aria-hidden>U</span>
        <div>
          <b className="serif" style={{ fontSize: 20 }}>UniNote</b> <span className="chip tnum">0.1.0</span>
          <div className="small muted">The universal engineering notebook.</div>
        </div>
      </div>
      <ul className="set-principles">
        <li><CheckCircle2 size={15} /> <span><b>No account.</b> Open it and write; your notes never need a sign-up.</span></li>
        <li><CheckCircle2 size={15} /> <span><b>No tracking.</b> Nothing about you or your notes leaves the device.</span></li>
        <li><CheckCircle2 size={15} /> <span><b>Open formats.</b> Markdown, CSV, original files and plain JSON — leaving is always one export away.</span></li>
        <li><CheckCircle2 size={15} /> <span><b>Works offline.</b> Search, calculation, PDF reading, sketching, export and history all work without a network.</span></li>
      </ul>
      <div className="set-actions">
        <button className="btn outline" onClick={() => setUI({ shortcutsOpen: true })}><Keyboard size={14} /> Keyboard shortcuts</button>
      </div>
    </Section>
  );
}

// ------------------------------------------------------------------ Danger

function Danger() {
  const wipe = async () => {
    const ok = await confirmDialog({ title: 'Delete all local data?', message: 'Every vault, notebook, page, attachment, source and history on this device will be deleted. This cannot be undone. Export a backup first if you might need anything.', confirm: 'Continue…', danger: true });
    if (!ok) return;
    const typed = await ask({ title: 'Type DELETE to confirm', label: 'This is the last step', placeholder: 'DELETE', confirm: 'Delete everything', danger: true });
    if (typed?.trim() !== 'DELETE') { if (typed != null) toast('Nothing was deleted'); return; }
    try { db.close(); } catch { /* ignore */ }
    const req = indexedDB.deleteDatabase('uninote');
    const done = () => {
      try { Object.keys(localStorage).filter((k) => k.startsWith('uninote')).forEach((k) => localStorage.removeItem(k)); } catch { /* ignore */ }
      location.reload();
    };
    req.onsuccess = done;
    req.onerror = done;
    req.onblocked = () => toast('Close UniNote in other tabs to finish deleting', { tone: 'warn' });
  };
  return (
    <Section id="danger" title="Danger zone" icon={AlertOctagon} tone="danger">
      <Row label="Delete all local data" hint="Removes everything UniNote stored in this browser. Asks twice.">
        <button className="btn danger outline" onClick={wipe}><Trash2 size={14} /> Delete everything…</button>
      </Row>
    </Section>
  );
}
