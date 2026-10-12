import { describe, it, expect } from 'vitest';
import { calc, page, stateWith } from '../../test/calc-fixture';
import { makeBlock } from '../blocks/defaults';
import { evaluatePage } from './engine';

describe('calculation engine', () => {
  it('evaluates the spec example with units carried and checked', () => {
    const r = calc('L = 4.2 m\nw = 12 kN/m\nE = 200 GPa\nI = 8360 cm^4\ndelta = 5*w*L^4 / (384*E*I) -> mm\nlimit = L / 360 -> mm\ndelta < limit');
    expect(r.delta.display).toBe('2.91 mm');
    expect(r.limit.display).toBe('11.7 mm');
    expect(r['delta < limit'].display).toBe('OK');
    expect(r['delta < limit'].check?.ok).toBe(true);
  });

  it('reports unit errors in place and blocks every dependant', () => {
    const r = calc('L = 4.2 m\nw = 12 kN/m\nbad = w + L\nworse = bad * 2\nfine = L * 2');
    expect(r.bad.error).toMatch(/cannot add kN\/m to m/);
    expect(r.worse.blockedBy).toBe('bad');
    expect(r.fine.display).toBe('8.4 m');
  });

  it('distinguishes gauge pressure and temperature differences', () => {
    const r = calc('P = 15 bar(g)\nP_psi = P -> psi\nT_in = 20 degC\nT_out = 65 degC\ndT = T_out - T_in\nT_K = T_in -> K');
    expect(r.P.display).toBe('15 bar(g)');
    expect(r.P_psi.display).toBe('218 psi(g)');
    expect(r.dT.display).toBe('45 K');
    expect(r.dT.tag).toBe('ΔT');
    expect(r.T_K.display).toBe('293 K');
  });

  it('handles US customary engineering units', () => {
    const r = calc('F = 10 kip\nA = 2 in^2\nsigma = F / A -> ksi\nM = 12 kip*ft -> kN*m\nP = 7.5 hp -> kW\nq = 50 gpm -> m^3/h');
    expect(r.sigma.display).toBe('5 ksi');
    expect(r.M.display).toBe('16.3 kN·m');
    expect(r.P.display).toBe('5.59 kW');
    expect(r.q.display).toBe('11.4 m³/h');
  });

  it('refuses functions that would redefine units, run code or solve', () => {
    const r = calc('a = createUnit("foo", "2 m")\nb = evaluate("1+1")\nc = derivative("x^2", "x")\nf = evaluate\nok = det([[2,1],[1,3]])');
    expect(r.a.error).toMatch(/createUnit/);
    expect(r.b.error).toMatch(/evaluate/);
    expect(r.c.error).toMatch(/derivative/);
    expect(r.f.error).toMatch(/evaluate/);
    expect(r.ok.display).toBe('5');
  });

  it('errors on forward references instead of solving', () => {
    const r = calc('a = b * 2\nb = 3 m');
    expect(r.a.error).toMatch(/defined further down/);
  });

  it('borrows a value from another page and shows its origin', () => {
    const other = page('p2', 'Beam B3', [makeBlock('calc', { source: 'delta = 2.5 mm' })]);
    const r = calc('d2 = @Beam B3.delta * 2 -> mm', [other]);
    expect(r.d2.display).toBe('5 mm');
    expect(r.d2.refs[0]?.pageId).toBe('p2');
  });

  it('respects per-page and per-line significant figures', () => {
    const b = makeBlock('calc', { source: 'x = 2 m / 3\ny = 2 m / 3', sigFigs: { y: 5 } });
    const p = page('p1', 'Sheet', [b], { sigFigs: 2 });
    const s = stateWith([p]);
    const lines = evaluatePage(p, s).blocks.get(b.id)!;
    expect(lines.find((l) => l.name === 'x')?.display).toBe('0.67 m');
    expect(lines.find((l) => l.name === 'y')?.display).toBe('0.66667 m');
  });
});

describe('calculation engine — defect fixes', () => {
  it('B-1: a frozen result under decimal-comma locale keeps its pinned value downstream', () => {
    // The result was pinned as "3,5 m" (page locale); the input has since changed to 2.5 m.
    const b = makeBlock('calc', { source: 'a = 2.5 m\nb = a * 2', frozen: { a: '3,5 m' } });
    const p = page('p1', 'Sheet', [b]);
    const s = stateWith([p], ',');
    const lines = evaluatePage(p, s).blocks.get(b.id)!;
    const a = lines.find((l) => l.name === 'a')!;
    const bb = lines.find((l) => l.name === 'b')!;
    expect(a.frozen).toBe('3,5 m');
    expect(a.live).toBe('2,5 m');
    expect(bb.display).toBe('7 m'); // downstream uses the pinned value, as the sheet shows
    expect(bb.error).toBeUndefined();
  });

  it('B-2: a °C literal in a product is explained, a symbol is not nagged', () => {
    const r = calc('m = 2 kg\ncp = 4.18 kJ/(kg*K)\nQ = m * cp * 5 degC\nT = 300 K\nPV = 8.314 J/(mol*K) * T');
    expect(r.Q.warn).toMatch(/absolute temperature in kelvin/);
    expect(r.PV.warn).toBeUndefined();
  });

  it('B-3: warns when a literal unit is also a name defined above', () => {
    const r = calc('m = 50 kg\nF = 2 m * 3 N');
    expect(r.F.warn).toMatch(/means the unit/);
    expect(r.F.display).toBe('6 N·m');
  });

  it('B-4: converts between Hz/rpm and rad/s treating rad as a number', () => {
    const r = calc('n = 1450 rpm\nomega = 2*pi*n -> rad/s\nn2 = omega / (2*pi) -> rpm\nf = 50 Hz\nw2 = 2*pi*f -> rad/s');
    expect(r.omega.display).toBe('152 rad/s');
    expect(r.n2.display).toBe('1450 rpm');
    expect(r.w2.display).toBe('314 rad/s');
  });
});
