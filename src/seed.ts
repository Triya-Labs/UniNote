import { db } from './db';
import type { Block, Notebook, Page, Source } from './types';
import { makeBlock, txt, h } from './blocks/defaults';
import { uid } from './util/id';
import { isoDate, longDate } from './util/dates';

/** Seed a fresh vault with the "Start here" notebook: one of each block, real and deletable. */
export async function seedVault(vaultId: string) {
  const now = Date.now();
  const day = 864e5;
  const nb = (title: string, icon: string, color: string, order: number): Notebook => ({
    id: uid(), vaultId, title, icon, color, order, createdAt: now, updatedAt: now
  });
  const start = nb('Start here', '🧭', 'teal', 1);
  const proj = nb('Pump skid 2025', '🛠️', 'blue', 2);

  const src = (s: Partial<Source> & { title: string }): Source => ({
    id: uid(), vaultId, kind: 'document', createdAt: now, updatedAt: now, ...s
  });
  const ec3 = src({ title: 'Eurocode 3: Design of steel structures — Part 1-1', identifier: 'EN 1993-1-1:2005', docType: 'standard', year: '2005', publisher: 'CEN' });
  const ipe = src({ title: 'IPE 300 section properties', docType: 'datasheet', publisher: 'ArcelorMittal', year: '2023' });
  const udl = src({ title: 'Assumed uniformly distributed load', kind: 'assumption', summary: 'Floor load + finishes, pending architect confirmation.' });
  const iso = src({ title: 'Measurement of fluid flow by means of pressure differential devices', identifier: 'ISO 5167-2:2003', docType: 'standard', year: '2003' });
  const paper = src({ title: 'Cavitation in centrifugal pumps', authors: 'Brennen, C. E.', year: '1994', docType: 'book', publisher: 'Oxford University Press', summary: 'Classic reference on cavitation inception and NPSH.' });
  const meas = src({ title: 'Thermocouple TC-04 calibration', kind: 'measurement', instrument: 'Fluke 724, TC type K', measuredBy: 'Me', measuredAt: now - 3 * day });

  const page = (o: Partial<Page> & { title: string; notebookId: string; blocks: Block[] }): Page => ({
    id: uid(), vaultId, parentId: null, order: 0, kind: 'free', createdAt: now, updatedAt: now,
    header: {}, props: {}, tags: [], status: 'draft', statusLog: [], rev: 'A', locked: false, comments: [], ...o
  });

  // ---------------------------------------------------------- Welcome
  const beamId = uid();
  const welcomeCalc = makeBlock('calc', {
    source: 'a = 3 m\nb = 4 m\nc = sqrt(a^2 + b^2)\nF = 2.5 kN\nM = F * c   -> kN*m'
  });
  const welcome = page({
    title: 'Welcome to UniNote', notebookId: start.id, order: 0, tags: ['tour'],
    blocks: [
      txt('UniNote is a notebook where a sentence, a sketch, an equation and a number with its unit sit together in one line of thought. Everything here stays on **this device**, works offline, and exports to open formats.'),
      makeBlock('callout', { type: 'note', text: 'Type **/** on an empty line to insert any block. Press **Ctrl+K** to search or run a command. Press **?** for shortcuts.' }),
      h('Text, math and links', 2),
      txt('Inline math like $\\sigma = \\frac{F}{A}$ sits in a sentence. Link pages with [[Beam B3 — deflection check]] and tag with #tour or #fatigue.'),
      txt('Lists use markdown shortcuts', 'bullet'),
      txt('Start a line with `- `, `1. `, `# ` or `[] `', 'bullet'),
      h('Numbers with units', 2),
      txt('A calculation block carries units and checks them. Edit a value and watch the results ripple.'),
      welcomeCalc,
      makeBlock('equation', { latex: '\\delta_{max} = \\frac{5 w L^4}{384 E I}', numbered: true, label: 'beam-deflection' }),
      h('Checklists and callouts', 2),
      makeBlock('checklist', { items: [
        { id: uid(), text: 'Open the Beam B3 calculation sheet', done: false },
        { id: uid(), text: 'Try the capture button (bottom right / top bar)', done: false },
        { id: uid(), text: 'Draw something in the sketch below', done: false }
      ] }),
      makeBlock('callout', { type: 'assumption', text: 'Ambient temperature is 20 °C unless measured.' }),
      makeBlock('callout', { type: 'question', text: 'Should the skid frame be galvanised or painted?' }),
      makeBlock('section', { title: 'Drawing and media' }),
      makeBlock('sketch', { paper: 'grid', height: 260, caption: 'Free-body sketch of the cantilever', strokes: [] }),
      makeBlock('diagram', {
        stencil: 'flowchart', height: 260, caption: 'Capture to issue flow',
        nodes: [
          { id: 'n1', kind: 'terminal', x: 30, y: 100, w: 120, h: 50, label: 'Capture' },
          { id: 'n2', kind: 'process', x: 210, y: 100, w: 120, h: 50, label: 'Calculate' },
          { id: 'n3', kind: 'decision', x: 390, y: 85, w: 130, h: 80, label: 'Checked?' },
          { id: 'n4', kind: 'terminal', x: 580, y: 100, w: 120, h: 50, label: 'Issue' }
        ],
        edges: [
          { id: 'e1', from: 'n1', to: 'n2', arrow: true },
          { id: 'e2', from: 'n2', to: 'n3', arrow: true },
          { id: 'e3', from: 'n3', to: 'n4', arrow: true, label: 'yes' }
        ]
      }),
      makeBlock('section', { title: 'Code, quotes and chemistry' }),
      makeBlock('code', { language: 'python', code: 'import numpy as np\n\n# Reynolds number\nrho, v, D, mu = 998, 2.1, 0.08, 1.0e-3\nRe = rho * v * D / mu\nprint(f"Re = {Re:.0f}")' }),
      makeBlock('quote', { text: 'Cavitation inception occurs when the local pressure falls below the vapour pressure of the liquid.', sourceId: paper.id, locator: 'p. 21' }),
      makeBlock('chemistry', { text: 'CH4 + 2O2 -> CO2 + 2H2O' }),
      makeBlock('stamp', { kind: 'time', at: now })
    ]
  });

  // ---------------------------------------------------------- Beam calc sheet
  const calcInputs = makeBlock('calc', {
    source: [
      'L     = 4.2 m',
      'w     = 12 kN/m',
      'E     = 200 GPa',
      'I     = 8360 cm^4'
    ].join('\n'),
    lineSources: {
      w: [{ sourceId: udl.id }],
      E: [{ sourceId: ec3.id, locator: 'cl. 3.2.6' }]
    }
  });
  const calcBody = makeBlock('calc', {
    source: [
      'delta = 5*w*L^4 / (384*E*I)   -> mm',
      'limit = L / 360               -> mm',
      'delta < limit',
      'M_max = w*L^2/8               -> kN*m',
      'W_el  = 557 cm^3',
      'sigma = M_max / W_el          -> MPa',
      'sigma_allow = 235 MPa / 1.0',
      'sigma < sigma_allow'
    ].join('\n'),
    lineSources: { W_el: [{ sourceId: ipe.id, locator: 'Table 1' }] }
  });
  const beam = page({
    id: beamId, title: 'Beam B3 — deflection check', notebookId: proj.id, order: 0, kind: 'calc', tags: ['beam', 'steel'],
    header: { Project: 'Pump skid 2025', Subject: 'Support beam B3 under pump P-101', 'Calc no.': 'C-014', By: 'Me', Date: isoDate(now - 2 * day) },
    blocks: [
      makeBlock('section', { title: 'Inputs' }),
      txt('Simply supported IPE 300, uniformly distributed load from the skid deck.'),
      calcInputs,
      makeBlock('sketch', { paper: 'grid', height: 220, caption: 'Load case: simply supported beam with UDL w over span L', strokes: [] }),
      makeBlock('section', { title: 'Calculation' }),
      makeBlock('equation', { latex: '\\delta = \\frac{5 w L^4}{384 E I}', numbered: true }),
      calcBody,
      makeBlock('section', { title: 'Results' }),
      makeBlock('callout', { type: 'decision', text: 'IPE 300 is adequate for deflection (L/360) and bending.' }),
      makeBlock('callout', { type: 'verify', text: 'Confirm deck load with the architect before issue.' }),
      makeBlock('section', { title: 'References' }),
      txt(`EN 1993-1-1:2005, cl. 3.2.6 and section properties datasheet IPE 300.`)
    ]
  });

  // ---------------------------------------------------------- Experiment
  const logCols = { t: uid(), tin: uid(), tout: uid(), flow: uid() };
  const rows = [0, 5, 10, 15, 20, 25, 30, 35].map((m, i) => ({
    id: uid(),
    cells: {
      [logCols.t]: `${String(9 + Math.floor((m + 10) / 60)).padStart(2, '0')}:${String((m + 10) % 60).padStart(2, '0')}`,
      [logCols.tin]: (20.1 + i * 0.05).toFixed(1),
      [logCols.tout]: (20.4 + 14 * (1 - Math.exp(-i / 2.6))).toFixed(1),
      [logCols.flow]: (0.42 + (i % 3) * 0.01).toFixed(2)
    }
  }));
  const log = makeBlock('datalog', {
    title: 'Heater warm-up', name: 'warmup', running: false,
    columns: [
      { id: logCols.t, name: 'Time', type: 'time' },
      { id: logCols.tin, name: 'T_in', type: 'number', unit: 'degC' },
      { id: logCols.tout, name: 'T_out', type: 'number', unit: 'degC' },
      { id: logCols.flow, name: 'Flow', type: 'number', unit: 'L/s' }
    ],
    rows
  });
  const water = makeBlock('property', {
    name: 'water', title: 'Water at 25 °C', category: 'fluid',
    props: [
      { key: 'rho', label: 'Density', value: '997 kg/m^3' },
      { key: 'cp', label: 'Specific heat', value: '4.18 kJ/(kg*K)' },
      { key: 'mu', label: 'Dynamic viscosity', value: '0.89 mPa*s' }
    ]
  });
  const exp = page({
    title: 'Heat exchanger HX-2 warm-up test', notebookId: proj.id, order: 1, kind: 'experiment', tags: ['hx', 'test'],
    createdAt: now - 3 * day, updatedAt: now - 3 * day,
    header: { 'Experiment no.': 'EXP-007', 'Sample ID': 'HX-2', Operator: 'Me', Date: isoDate(now - 3 * day) },
    blocks: [
      makeBlock('section', { title: 'Objective' }),
      txt('Measure the warm-up time constant of HX-2 at nominal flow.'),
      makeBlock('section', { title: 'Setup' }),
      txt('Thermocouples TC-03 (inlet) and TC-04 (outlet), magnetic flow meter FM-1.'),
      water,
      makeBlock('section', { title: 'Data log' }),
      log,
      makeBlock('plot', { mode: 'table', tableBlockId: log.id, x: logCols.t, series: [{ y: logCols.tout, label: 'T_out' }, { y: logCols.tin, label: 'T_in' }], chart: 'line', title: 'Outlet temperature' }),
      makeBlock('calc', { source: 'm_dot = 0.42 L/s * water.rho   -> kg/s\ndT = 34.2 degC - 20.1 degC\nQ = m_dot * water.cp * (34.2 K - 20.1 K)  -> kW' }),
      makeBlock('section', { title: 'Observations' }),
      makeBlock('callout', { type: 'verify', text: 'T_out overshoot at 09:25 — check TC-04 seating.' }),
      makeBlock('section', { title: 'Conclusion' }),
      txt('Time constant approx. 13 min at 0.42 L/s.')
    ]
  });

  // ---------------------------------------------------------- Meeting
  const meeting = page({
    title: 'Skid design review', notebookId: proj.id, order: 2, kind: 'meeting', tags: ['review'],
    createdAt: now - day, updatedAt: now - day,
    header: { Date: isoDate(now - day), Time: '10:00', Attendees: 'Me, A. Rao, J. Kim', Location: 'Room 3' },
    blocks: [
      makeBlock('section', { title: 'Decisions' }),
      makeBlock('callout', { type: 'decision', text: 'Use IPE 300 for B3; re-check if deck load exceeds 12 kN/m.' }),
      makeBlock('callout', { type: 'decision', text: 'Gasket material changed to spiral wound for N3.' }),
      makeBlock('section', { title: 'Actions' }),
      makeBlock('checklist', { items: [
        { id: uid(), text: 'Send B3 calc for check', done: false, owner: 'Me', due: isoDate(now + 2 * day) },
        { id: uid(), text: 'Confirm deck load with architect', done: false, owner: 'A. Rao', due: isoDate(now + 5 * day) },
        { id: uid(), text: 'Order spiral wound gaskets', done: true, owner: 'J. Kim', due: isoDate(now - day), doneBy: 'J. Kim', doneAt: now - day / 2 }
      ] })
    ]
  });

  // ---------------------------------------------------------- Site note
  const site = page({
    title: 'P-101 nozzle N3 inspection', notebookId: proj.id, order: 3, kind: 'site', tags: ['inspection', 'gasket'],
    createdAt: now - 4 * day, updatedAt: now - 4 * day,
    header: { Location: 'Bay 2, skid PS-1', 'Equipment no.': 'P-101', Inspector: 'Me', Date: isoDate(now - 4 * day) },
    blocks: [
      makeBlock('stamp', { kind: 'time', at: now - 4 * day }),
      txt('Gasket face damage on N3, approx. 30° arc at 2 o\'clock. Suspect misalignment during last maintenance. Cavitation pitting on impeller eye also noted.'),
      makeBlock('checklist', { items: [
        { id: uid(), text: 'Replace N3 gasket', done: false, owner: 'J. Kim' },
        { id: uid(), text: 'Check flange alignment', done: false },
        { id: uid(), text: 'Photograph impeller after removal', done: false }
      ] }),
      makeBlock('callout', { type: 'warning', text: 'Do not restart P-101 before alignment check.' })
    ]
  });

  // ---------------------------------------------------------- cross-page
  const xref = page({
    title: 'Pump support summary', notebookId: proj.id, order: 4, tags: ['summary'],
    blocks: [
      txt('Values borrowed from [[Beam B3 — deflection check]] stay linked to their origin.'),
      makeBlock('calc', { source: 'd_B3 = @Beam B3 — deflection check.delta   -> mm\nmargin = 1 - d_B3 / (4.2 m / 360)' })
    ]
  });

  // Journal entries on a few past days, so the calendar strip has dots.
  const jnb = (await db.notebooks.where('vaultId').equals(vaultId).toArray()).find((n) => n.system === 'journal')!;
  const journals = [3, 1].map((d) =>
    page({
      title: longDate(isoDate(now - d * day)), notebookId: jnb.id, kind: 'journal', journalDate: isoDate(now - d * day), createdAt: now - d * day, updatedAt: now - d * day,
      blocks: [txt(d === 3 ? 'Ran HX-2 warm-up test, see [[Heat exchanger HX-2 warm-up test]]. #test' : 'Design review for the skid. Actions logged in [[Skid design review]].')]
    })
  );

  await db.notebooks.bulkPut([start, proj]);
  await db.sources.bulkPut([ec3, ipe, udl, iso, paper, meas]);
  await db.pages.bulkPut([welcome, beam, exp, meeting, site, xref, ...journals]);
  await db.views.bulkPut([
    { id: uid(), vaultId, name: 'My open actions', query: 'is:action open' },
    { id: uid(), vaultId, name: 'Everything unsourced', query: 'is:unsourced' }
  ]);
}
