import { db } from './db';
import type { Block, Notebook, Page, SavedView, Source, UseCase } from './types';
import { makeBlock, txt, h } from './blocks/defaults';
import { uid } from './util/id';
import { isoDate, longDate } from './util/dates';

/** What a use needs from the shared welcome notebook, and its own sample notebook. Every record carries `sample`, so the
 *  whole set can be taken out again in one step (sample.ts). */
export interface Seed { notebooks: Notebook[]; sources: Source[]; pages: Page[]; views: SavedView[] }

const day = 864e5;

/** Makers for one vault's sample records. */
function makers(vaultId: string, now: number) {
  return {
    nb: (title: string, icon: string, color: string, order: number): Notebook => ({
      id: uid(), vaultId, title, icon, color, order, createdAt: now, updatedAt: now, sample: now
    }),
    src: (s: Partial<Source> & { title: string }): Source => ({
      id: uid(), vaultId, kind: 'document', createdAt: now, updatedAt: now, sample: now, ...s
    }),
    page: (o: Partial<Page> & { title: string; notebookId: string; blocks: Block[] }): Page => {
      const p: Page = {
        id: uid(), vaultId, parentId: null, order: 0, kind: 'free', createdAt: now, updatedAt: now,
        header: {}, props: {}, tags: [], status: 'draft', statusLog: [], rev: 'A', locked: false, comments: [], ...o
      };
      return { ...p, sample: p.updatedAt };
    }
  };
}
type Makers = ReturnType<typeof makers>;

interface Project { notebook: Notebook; sources: Source[]; pages: Page[]; /** the page the welcome tour points at */ tour: string; journal: string[] }

/** The sample notes for a use: "Start here" (one of each block) and a small project. */
export function buildSeed(vaultId: string, use: UseCase, journalId: string, now = Date.now()): Seed {
  const m = makers(vaultId, now);
  const start = m.nb('Start here', '🧭', 'teal', 1);
  const project = { engineer: engineerProject, student: studentProject, researcher: researcherProject, professional: officeProject }[use](m, now);
  const quote = m.src({ title: 'Cavitation in centrifugal pumps', authors: 'Brennen, C. E.', year: '1994', docType: 'book', publisher: 'Oxford University Press', summary: 'Classic reference on cavitation inception and NPSH.' });
  // Journal entries on a few past days, so the calendar strip has dots.
  const journals = project.journal.map((text, i) => {
    const at = now - [3, 1][i] * day;
    return m.page({ title: longDate(isoDate(at)), notebookId: journalId, kind: 'journal', journalDate: isoDate(at), createdAt: at, updatedAt: at, blocks: [txt(text)] });
  });
  return {
    notebooks: [start, project.notebook],
    sources: [...project.sources, quote],
    pages: [welcomePage(m, start.id, project.tour, quote.id, now), ...project.pages, ...journals],
    views: [
      { id: uid(), vaultId, name: 'My open actions', query: 'is:action open', sample: now },
      { id: uid(), vaultId, name: 'Everything unsourced', query: 'is:unsourced', sample: now }
    ]
  };
}

/** Seed a fresh vault with sample notes: real and deletable. */
export async function seedVault(vaultId: string, use: UseCase = 'engineer') {
  const jnb = (await db.notebooks.where('vaultId').equals(vaultId).toArray()).find((n) => n.system === 'journal')!;
  const seed = buildSeed(vaultId, use, jnb.id);
  await db.notebooks.bulkPut(seed.notebooks);
  await db.sources.bulkPut(seed.sources);
  await db.pages.bulkPut(seed.pages);
  await db.views.bulkPut(seed.views);
}

// ------------------------------------------------------------------ engineer: a pump skid

function engineerProject({ nb, src, page }: Makers, now: number): Project {
  const proj = nb('Pump skid 2025', '🛠️', 'blue', 2);
  const ec3 = src({ title: 'Eurocode 3: Design of steel structures — Part 1-1', identifier: 'EN 1993-1-1:2005', docType: 'standard', year: '2005', publisher: 'CEN' });
  const ipe = src({ title: 'IPE 300 section properties', docType: 'datasheet', publisher: 'ArcelorMittal', year: '2023' });
  const udl = src({ title: 'Assumed uniformly distributed load', kind: 'assumption', summary: 'Floor load + finishes, pending architect confirmation.' });
  const iso = src({ title: 'Measurement of fluid flow by means of pressure differential devices', identifier: 'ISO 5167-2:2003', docType: 'standard', year: '2003' });
  const meas = src({ title: 'Thermocouple TC-04 calibration', kind: 'measurement', instrument: 'Fluke 724, TC type K', measuredBy: 'Me', measuredAt: now - 3 * day });


  const beamId = uid();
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

  return {
    notebook: proj, sources: [ec3, ipe, udl, iso, meas], pages: [beam, exp, meeting, site, xref], tour: beam.title,
    journal: ['Ran HX-2 warm-up test, see [[Heat exchanger HX-2 warm-up test]]. #test', 'Design review for the skid. Actions logged in [[Skid design review]].']
  };
}

// ------------------------------------------------------------------ student: a statics course

function studentProject({ nb, src, page }: Makers, now: number): Project {
  const course = nb('Statics', '🎓', 'blue', 2);
  const book = src({ title: 'Engineering Mechanics: Statics', authors: 'Hibbeler, R. C.', docType: 'book', publisher: 'Pearson' });
  const lecture = page({
    title: 'Lecture 4 — Equilibrium of a beam', notebookId: course.id, order: 0, kind: 'lecture', tags: ['equilibrium'],
    createdAt: now - 3 * day, updatedAt: now - 3 * day,
    header: { Course: 'Statics', Topic: 'Support reactions', Lecturer: '', Date: isoDate(now - 3 * day) },
    blocks: [
      makeBlock('audio', { caption: 'Record the lecture here. What you write while it records is linked to that moment.' }),
      makeBlock('section', { title: 'Notes' }),
      txt('A body at rest has no net force and no net moment. In two dimensions that gives three equations, so a beam on a pin and a roller can be solved by hand.'),
      makeBlock('equation', { latex: '\\sum F_x = 0 \\qquad \\sum F_y = 0 \\qquad \\sum M_A = 0', numbered: true, label: 'equilibrium' }),
      txt('Take moments about a support: its own reaction drops out, which leaves one unknown.'),
      makeBlock('equation', { latex: 'R_B = \\frac{P\\,a}{L}', numbered: true, label: 'point-load reaction' }),
      makeBlock('section', { title: 'Key points' }),
      txt('A roller gives one reaction, a pin gives two, a fixed end gives two and a moment', 'bullet'),
      txt('Replace a distributed load by its resultant at the centroid', 'bullet'),
      makeBlock('section', { title: 'Questions' }),
      makeBlock('callout', { type: 'question', text: 'What happens when there are more reactions than equations?' })
    ]
  });
  const problem = page({
    title: 'Problem 4.2 — Simply supported beam', notebookId: course.id, order: 1, kind: 'problem', tags: ['equilibrium', 'homework'],
    createdAt: now - 2 * day, updatedAt: now - 2 * day,
    header: { Course: 'Statics', 'Problem no.': '4.2', Date: isoDate(now - 2 * day) },
    blocks: [
      makeBlock('section', { title: 'Given' }),
      txt('A beam of length L rests on a pin at A and a roller at B. A load P acts at distance a from A, and the beam carries a uniform load w along its whole length.'),
      makeBlock('calc', { source: 'L = 6 m\nP = 10 kN\na = 2 m\nw = 3 kN/m', lineSources: Object.fromEntries(['L', 'P', 'a', 'w'].map((k) => [k, [{ sourceId: book.id }]])) }),
      makeBlock('section', { title: 'Find' }),
      txt('The reactions at A and B', 'bullet'),
      makeBlock('section', { title: 'Solution' }),
      txt('Moments about A give the reaction at B. Vertical equilibrium then gives the reaction at A.'),
      makeBlock('calc', { source: 'R_B = (P*a + w*L*L/2) / L   -> kN\nR_A = P + w*L - R_B         -> kN' }),
      makeBlock('section', { title: 'Check' }),
      txt('Moments about B must vanish too.'),
      makeBlock('calc', { source: 'M_B = R_A*L - P*(L - a) - w*L*L/2   -> kN*m\nabs(M_B) < 0.001 kN*m' })
    ]
  });
  const sheet = page({
    title: 'Statics formula sheet', notebookId: course.id, order: 2, kind: 'formula', header: { Course: 'Statics' },
    blocks: [txt('Press **Collect** above to bring in the numbered equations from the other pages of this notebook.')]
  });
  const todo = page({
    title: 'This week', notebookId: course.id, order: 3,
    blocks: [makeBlock('checklist', { items: [
      { id: uid(), text: 'Hand in problem set 4', done: false, due: isoDate(now + 3 * day) },
      { id: uid(), text: 'Make study cards from [[Lecture 4 — Equilibrium of a beam]]', done: false, due: isoDate(now + day) },
      { id: uid(), text: 'Read the chapter on trusses', done: false }
    ] })]
  });
  return {
    notebook: course, sources: [book], pages: [lecture, problem, sheet, todo], tour: problem.title,
    journal: ['Statics lecture on support reactions: [[Lecture 4 — Equilibrium of a beam]]. #lecture', 'Worked through [[Problem 4.2 — Simply supported beam]] and checked it with moments about B.']
  };
}

// ------------------------------------------------------------------ researcher: a cooling experiment

function researcherProject({ nb, src, page }: Makers, now: number): Project {
  const study = nb('Cooling study', '🔬', 'violet', 2);
  const text = src({ title: 'Fundamentals of Heat and Mass Transfer', authors: 'Incropera, F. P.; DeWitt, D. P.', docType: 'book', publisher: 'Wiley' });
  const cols = { t: uid(), temp: uid() };
  // Newton cooling from 80 °C towards 20 °C with a time constant of 10 min.
  const rows = [0, 2, 4, 6, 8, 10, 15, 20].map((t) => ({ id: uid(), cells: { [cols.t]: String(t), [cols.temp]: (20 + 60 * Math.exp(-t / 10)).toFixed(1) } }));
  const table = makeBlock('table', {
    title: 'Run 1', name: 'run1',
    columns: [{ id: cols.t, name: 't', type: 'number', unit: 'min' }, { id: cols.temp, name: 'T', type: 'number', unit: 'degC' }], rows
  });
  const run = page({
    title: 'Run 1 — Cooling of a copper block', notebookId: study.id, order: 0, kind: 'experiment', tags: ['cooling'],
    createdAt: now - 3 * day, updatedAt: now - 3 * day,
    header: { 'Experiment no.': 'E-01', 'Sample ID': 'Cu-1', Operator: 'Me', Date: isoDate(now - 3 * day) },
    blocks: [
      makeBlock('section', { title: 'Objective' }),
      txt('Find the time constant of a copper block cooling in still air.'),
      makeBlock('section', { title: 'Setup' }),
      txt('Block heated to 80 °C and hung in a room at 20 °C. One thermocouple in the centre.'),
      makeBlock('equation', { latex: 'T(t) = T_\\infty + (T_0 - T_\\infty)\\,e^{-t/\\tau}', numbered: true, label: 'cooling' }),
      makeBlock('section', { title: 'Data' }),
      table,
      makeBlock('plot', { mode: 'table', tableBlockId: table.id, x: cols.t, series: [{ y: cols.temp, label: 'T' }], chart: 'line', title: 'Block temperature' }),
      makeBlock('section', { title: 'Conclusion' }),
      txt('After 10 min the excess temperature has dropped to 37 % of its start value, so the time constant is about 10 min.'),
      makeBlock('callout', { type: 'assumption', text: 'The block is at one temperature throughout (Biot number well below 0.1).' })
    ]
  });
  const lit = page({
    title: 'Lumped capacitance method', notebookId: study.id, order: 1, kind: 'literature', tags: ['cooling', 'theory'],
    createdAt: now - 2 * day, updatedAt: now - 2 * day, header: { Citation: 'Incropera and DeWitt', Year: '' },
    blocks: [
      makeBlock('section', { title: 'Summary' }),
      txt('A solid can be treated as having one temperature when conduction inside it is much faster than convection at its surface. The Biot number compares the two.', 'p'),
      makeBlock('equation', { latex: 'Bi = \\frac{h L_c}{k} < 0.1', numbered: true, label: 'biot' }),
      makeBlock('calc', { source: 'h = 10 W/(m^2*K)\nL_c = 1 cm\nk = 400 W/(m*K)\nBi = h*L_c/k\nBi < 0.1', lineSources: { k: [{ sourceId: text.id }] } }),
      makeBlock('section', { title: 'My questions' }),
      makeBlock('callout', { type: 'question', text: 'How much of the cooling is radiation at 80 °C?' })
    ]
  });
  const meeting = page({
    title: 'Group meeting', notebookId: study.id, order: 2, kind: 'meeting', createdAt: now - day, updatedAt: now - day,
    header: { Date: isoDate(now - day), Time: '14:00', Attendees: 'Me', Location: '' },
    blocks: [
      makeBlock('section', { title: 'Decisions' }),
      makeBlock('callout', { type: 'decision', text: 'Repeat the run with a fan to change the heat transfer coefficient.' }),
      makeBlock('section', { title: 'Actions' }),
      makeBlock('checklist', { items: [
        { id: uid(), text: 'Calibrate the thermocouple in ice water', done: false, owner: 'Me', due: isoDate(now + 2 * day) },
        { id: uid(), text: 'Plan run 2 with forced air', done: false, owner: 'Me', due: isoDate(now + 6 * day) }
      ] })
    ]
  });
  return {
    notebook: study, sources: [text], pages: [run, lit, meeting], tour: run.title,
    journal: ['First cooling run: [[Run 1 — Cooling of a copper block]]. #experiment', 'Group meeting, next steps in [[Group meeting]].']
  };
}

// ------------------------------------------------------------------ other professional: a client project

function officeProject({ nb, page }: Makers, now: number): Project {
  const proj = nb('Office move', '📁', 'blue', 2);
  const cost = { item: uid(), price: uid() };
  const meeting = page({
    title: 'Client kick-off meeting', notebookId: proj.id, order: 0, kind: 'meeting', tags: ['client'],
    createdAt: now - 3 * day, updatedAt: now - 3 * day,
    header: { Date: isoDate(now - 3 * day), Time: '10:00', Attendees: 'Me, client team', Location: 'Client office' },
    blocks: [
      makeBlock('section', { title: 'Agenda' }),
      txt('Scope and dates', 'bullet'), txt('Budget', 'bullet'), txt('Who decides what', 'bullet'),
      makeBlock('section', { title: 'Decisions' }),
      makeBlock('callout', { type: 'decision', text: 'The move happens over one weekend so that no working day is lost.' }),
      makeBlock('section', { title: 'Actions' }),
      makeBlock('checklist', { items: [
        { id: uid(), text: 'Send the draft plan', done: false, owner: 'Me', due: isoDate(now + 2 * day) },
        { id: uid(), text: 'Confirm the floor plan', done: false, owner: 'Client', due: isoDate(now + 5 * day) }
      ] })
    ]
  });
  const budget = page({
    title: 'Budget estimate', notebookId: proj.id, order: 1, tags: ['budget'],
    blocks: [
      txt('Change a number and the total follows.'),
      makeBlock('table', {
        title: 'Costs', name: 'costs', totals: true,
        columns: [{ id: cost.item, name: 'Item', type: 'text' }, { id: cost.price, name: 'Cost', type: 'number', total: 'sum' }],
        rows: [['Movers', '2400'], ['Packing material', '350'], ['Network setup', '1200']].map(([i, c]) => ({ id: uid(), cells: { [cost.item]: i, [cost.price]: c } }))
      }),
      makeBlock('calc', { source: 'estimate = 2400 + 350 + 1200\nreserve = 10 % * estimate\nbudget = estimate + reserve' })
    ]
  });
  const decision = page({
    title: 'Which moving company?', notebookId: proj.id, order: 2, kind: 'decision', createdAt: now - day, updatedAt: now - day,
    header: { ID: 'D-01', Deciders: 'Me, client', Date: isoDate(now - day) },
    blocks: [
      makeBlock('section', { title: 'Context' }), txt('Three quotes came in. See [[Budget estimate]] for the numbers.'),
      makeBlock('section', { title: 'Options' }), txt('Cheapest quote, weekday only', 'numbered'), txt('Mid-price quote, works weekends', 'numbered'),
      makeBlock('section', { title: 'Decision' }), makeBlock('callout', { type: 'decision', text: 'The mid-price company, because it works weekends.' }),
      makeBlock('section', { title: 'Consequences' }), txt('Book at least four weeks ahead', 'bullet')
    ]
  });
  return {
    notebook: proj, sources: [], pages: [meeting, budget, decision], tour: meeting.title,
    journal: ['Kick-off with the client, notes in [[Client kick-off meeting]]. #client', 'Chose the movers: [[Which moving company?]].']
  };
}

// ------------------------------------------------------------------ Start here

function welcomePage({ page }: Makers, notebookId: string, tour: string, quoteId: string, now: number): Page {
  const welcomeCalc = makeBlock('calc', {
    source: 'a = 3 m\nb = 4 m\nc = sqrt(a^2 + b^2)\nF = 2.5 kN\nM = F * c   -> kN*m'
  });
  return page({
    title: 'Welcome to UniNote', notebookId, order: 0, tags: ['tour'],
    blocks: [
      txt('UniNote is a notebook where a sentence, a sketch, an equation and a number with its unit sit together in one line of thought. Everything here stays on **this device**, works offline, and exports to open formats.'),
      makeBlock('callout', { type: 'note', text: 'Type **/** on an empty line to insert any block. Press **Ctrl+K** to search or run a command. Press **?** for shortcuts.' }),
      h('Text, math and links', 2),
      txt(`Inline math like $\\sigma = \\frac{F}{A}$ sits in a sentence. Link pages with [[${tour}]] and tag with #tour or #ideas.`),
      txt('Lists use markdown shortcuts', 'bullet'),
      txt('Start a line with `- `, `1. `, `# ` or `[] `', 'bullet'),
      h('Numbers with units', 2),
      txt('A calculation block carries units and checks them. Edit a value and watch the results ripple.'),
      welcomeCalc,
      makeBlock('equation', { latex: '\\delta_{max} = \\frac{5 w L^4}{384 E I}', numbered: true, label: 'beam-deflection' }),
      h('Checklists and callouts', 2),
      makeBlock('checklist', { items: [
        { id: uid(), text: `Open [[${tour}]]`, done: false },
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
      makeBlock('quote', { text: 'Cavitation inception occurs when the local pressure falls below the vapour pressure of the liquid.', sourceId: quoteId, locator: 'p. 21' }),
      makeBlock('chemistry', { text: 'CH4 + 2O2 -> CO2 + 2H2O' }),
      makeBlock('stamp', { kind: 'time', at: now })
    ]
  });
}
