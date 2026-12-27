// Worked examples: complete calculation sheets with real numbers, to be copied and changed.
import type { Block } from '../../types';
import { makeBlock, txt } from '../../blocks/defaults';

export type Discipline = 'civil' | 'mechanical' | 'electrical' | 'chemical';
export const DISCIPLINES: { id: Discipline; name: string }[] = [
  { id: 'civil', name: 'Civil and structural' }, { id: 'mechanical', name: 'Mechanical' },
  { id: 'electrical', name: 'Electrical' }, { id: 'chemical', name: 'Chemical and process' }
];

interface Spec {
  id: string; discipline: Discipline; title: string; blurb: string;
  about: string; given: string; formulas: [label: string, latex: string][]; work: string; note: string; tags: string[];
}
export interface Example extends Spec { blocks: () => Block[] }

const S: Spec[] = [
  // ------------------------------------------------------------------ civil
  {
    id: 'beam-udl', discipline: 'civil', title: 'Simply supported beam, uniform load', blurb: 'Reactions, bending stress and deflection check', tags: ['beam', 'steel'],
    about: 'Steel beam on two supports with a uniform load over its whole span.',
    given: 'L = 5 m\nw = 10 kN/m\nE = 200 GPa\nI_y = 8360 cm^4\nW_el = 557 cm^3\nf_y = 235 MPa',
    formulas: [['Bending moment', 'M = \\frac{w L^2}{8}'], ['Deflection', '\\delta = \\frac{5 w L^4}{384 E I_y}']],
    work: 'R_A = w*L/2   -> kN\nM_max = w*L^2/8   -> kN*m\nsigma = M_max/W_el   -> MPa\nsigma < f_y\ndelta = 5*w*L^4/(384*E*I_y)   -> mm\nlimit = L/250   -> mm\ndelta < limit',
    note: 'Use factored loads for strength and service loads for deflection, and check lateral-torsional buckling.'
  },
  {
    id: 'rc-beam', discipline: 'civil', title: 'Reinforced concrete beam, bending', blurb: 'Tension steel for a rectangular section, Eurocode 2 method', tags: ['concrete', 'beam'],
    about: 'Singly reinforced rectangular section in bending, simplified stress block.',
    given: 'M_Ed = 180 kN*m\nb = 300 mm\nd = 450 mm\nf_ck = 30 MPa\nf_yk = 500 MPa\nA_prov = 1257 mm^2   # 4 bars of 20 mm',
    formulas: [['Lever arm', 'z = d\\left(0.5 + \\sqrt{0.25 - \\frac{K}{1.134}}\\right), \\quad K = \\frac{M_{Ed}}{b d^2 f_{ck}}'], ['Tension steel', 'A_s = \\frac{M_{Ed}}{0.87 f_{yk} z}']],
    work: 'K = M_Ed/(b*d^2*f_ck)\nK < 0.167\nz = min(d*(0.5 + sqrt(0.25 - K/1.134)), 0.95*d)   -> mm\nA_s = M_Ed/(0.87*f_yk*z)   -> mm^2\nA_s < A_prov',
    note: 'Shear, minimum steel, crack width and cover are separate checks.'
  },
  {
    id: 'footing', discipline: 'civil', title: 'Square pad footing, plan size', blurb: 'Width from column load and allowable bearing pressure', tags: ['foundation'],
    about: 'Concentrically loaded square footing, service loads, allowable-stress method.',
    given: 'N_k = 800 kN\nq_a = 200 kPa\ngamma_c = 25 kN/m^3\nh_f = 0.5 m\nB = 2.1 m   # chosen width',
    formulas: [['Required width', 'B_{req} = \\sqrt{\\frac{N_k}{q_a - \\gamma_c h_f}}']],
    work: 'B_req = sqrt(N_k/(q_a - gamma_c*h_f))   -> m\nB_req < B\nq = N_k/B^2 + gamma_c*h_f   -> kPa\nq < q_a',
    note: 'Take the allowable pressure from the site investigation, and check settlement and punching shear.'
  },
  {
    id: 'column', discipline: 'civil', title: 'Column, Euler buckling load', blurb: 'Critical load and slenderness of a pinned column', tags: ['column', 'steel'],
    about: 'Elastic critical load of a straight column with the effective length factor of its end conditions.',
    given: 'L = 4 m\nk_e = 1.0   # pinned at both ends\nE = 200 GPa\nI_z = 1000 cm^4\nA_c = 50 cm^2\nN_Ed = 400 kN',
    formulas: [['Critical load', 'N_{cr} = \\frac{\\pi^2 E I_z}{(k_e L)^2}'], ['Slenderness', '\\lambda = \\frac{k_e L}{\\sqrt{I_z/A_c}}']],
    work: 'N_cr = pi^2*E*I_z/(k_e*L)^2   -> kN\nr_z = sqrt(I_z/A_c)   -> mm\nlambda = k_e*L/r_z\nratio = N_cr/N_Ed\nratio > 2.5',
    note: 'Design codes reduce this load for imperfections and yielding; use their buckling curves for the final check.'
  },
  {
    id: 'channel', discipline: 'civil', title: 'Open channel flow, Manning', blurb: 'Discharge and flow regime in a rectangular channel', tags: ['hydraulics'],
    about: 'Uniform flow in a rectangular concrete channel.',
    given: 'b = 2 m\ny = 0.8 m\nn_M = 0.013   # finished concrete\nS_0 = 0.001\nk_M = 1 m^(1/3)/s',
    formulas: [['Manning', 'v = \\frac{1}{n} R_h^{2/3} S_0^{1/2}']],
    work: 'A_w = b*y   -> m^2\nP_w = b + 2*y   -> m\nR_h = A_w/P_w   -> m\nv = k_M/n_M*R_h^(2/3)*sqrt(S_0)   -> m/s\nQ = v*A_w   -> m^3/s\nFr = v/sqrt(g*y)\nFr < 1',
    note: 'A Froude number below 1 means subcritical flow. Roughness varies with the age of the lining.'
  },
  // ------------------------------------------------------------------ mechanical
  {
    id: 'shaft', discipline: 'mechanical', title: 'Shaft in torsion', blurb: 'Torque from power and speed, shear stress in a solid shaft', tags: ['shaft'],
    about: 'Solid round shaft that carries steady torque only.',
    given: 'P_m = 15 kW\nn_s = 1450 rpm\nd = 30 mm\ntau_a = 40 MPa',
    formulas: [['Torque', 'T = \\frac{P}{2\\pi n}'], ['Shear stress', '\\tau = \\frac{16 T}{\\pi d^3}']],
    work: 'omega = 2*pi*n_s   -> rad/s\nT_s = P_m/omega   -> N*m\ntau = 16*T_s/(pi*d^3)   -> MPa\ntau < tau_a',
    note: 'Add bending, keyway stress concentration and fatigue for a real shaft.'
  },
  {
    id: 'bolt', discipline: 'mechanical', title: 'Bolt preload and tightening torque', blurb: 'Preload at 75 % of proof load for an M16 grade 8.8 bolt', tags: ['bolt'],
    about: 'Torque needed to reach a chosen preload, with a friction-based nut factor.',
    given: 'd = 16 mm\nA_t = 157 mm^2   # tensile stress area\nS_p = 600 MPa   # proof strength, grade 8.8\nK_n = 0.2   # nut factor, dry steel\nF_ext = 30 kN',
    formulas: [['Preload', 'F_i = 0.75 S_p A_t'], ['Torque', 'T = K F_i d']],
    work: 'F_i = 0.75*S_p*A_t   -> kN\nT_i = K_n*F_i*d   -> N*m\nF_ext < F_i',
    note: 'The nut factor varies by a quarter or more with lubrication. Measure the bolt stretch where preload is critical.'
  },
  {
    id: 'vessel', discipline: 'mechanical', title: 'Pressure vessel shell thickness', blurb: 'Cylindrical shell under internal pressure, ASME VIII-1 formula', tags: ['pressure', 'vessel'],
    about: 'Minimum wall of a thin cylindrical shell for circumferential stress.',
    given: 'P_d = 1.5 MPa\nR_i = 500 mm\nS_a = 138 MPa\nE_j = 0.85   # joint efficiency\nCA = 3 mm\nt_n = 10 mm   # chosen plate',
    formulas: [['Shell thickness', 't = \\frac{P R}{S E - 0.6 P}']],
    work: 't_min = P_d*R_i/(S_a*E_j - 0.6*P_d)   -> mm\nt_req = t_min + CA   -> mm\nt_req < t_n\nP_d < 0.385*S_a*E_j',
    note: 'Heads, nozzles, external pressure and mill tolerance need their own checks under the code that applies.'
  },
  {
    id: 'pump', discipline: 'mechanical', title: 'Pump power', blurb: 'Hydraulic and shaft power, with motor selection', tags: ['pump'],
    about: 'Power a centrifugal pump needs at its duty point.',
    given: 'Q = 50 m^3/h\nH_p = 32 m\nrho = 997 kg/m^3\neta_p = 0.72\nP_mot = 7.5 kW',
    formulas: [['Shaft power', 'P = \\frac{\\rho g Q H}{\\eta}']],
    work: 'P_h = rho*g*Q*H_p   -> kW\nP_s = P_h/eta_p   -> kW\nP_s*1.15 < P_mot',
    note: 'Check NPSH and the power at the end of the pump curve before choosing the motor.'
  },
  {
    id: 'bearing', discipline: 'mechanical', title: 'Ball bearing life', blurb: 'Basic rating life L10 in hours', tags: ['bearing'],
    about: 'Basic rating life of a deep groove ball bearing under constant load.',
    given: 'C_r = 35.1 kN   # dynamic load rating\nP_r = 4 kN   # equivalent load\nn_s = 1450 rpm\nL_goal = 5000 hour',
    formulas: [['Rating life', 'L_{10h} = \\frac{10^6}{n}\\left(\\frac{C}{P}\\right)^3']],
    work: 'L_10 = 1e6*(C_r/P_r)^3/n_s   -> hour\nL_10 > L_goal',
    note: 'Use an exponent of 10/3 for roller bearings, and the modified life for lubrication and contamination.'
  },
  // ------------------------------------------------------------------ electrical
  {
    id: 'voltage-drop', discipline: 'electrical', title: 'Cable voltage drop, three-phase', blurb: 'Drop along a feeder, in volts and percent', tags: ['cable'],
    about: 'Balanced three-phase load at the end of a cable.',
    given: 'V_LL = 400 V\nI_b = 80 A\nL_c = 60 m\nr_c = 0.727 ohm/km\nx_c = 0.086 ohm/km\npf = 0.85',
    formulas: [['Voltage drop', '\\Delta V = \\sqrt{3}\\, I L (r\\cos\\varphi + x\\sin\\varphi)']],
    work: 'sin_phi = sqrt(1 - pf^2)\ndV = sqrt(3)*I_b*L_c*(r_c*pf + x_c*sin_phi)   -> V\ndrop = dV/V_LL*100   # percent\ndrop < 3',
    note: 'Take resistance at working temperature from the cable data, and check current rating and fault protection.'
  },
  {
    id: 'motor-current', discipline: 'electrical', title: 'Motor full-load current', blurb: 'Line current of a three-phase motor from its nameplate', tags: ['motor'],
    about: 'Current drawn at rated output.',
    given: 'P_out = 22 kW\nV_LL = 400 V\neta_m = 0.92\npf = 0.86\nI_set = 45 A   # breaker rating',
    formulas: [['Line current', 'I = \\frac{P}{\\sqrt{3}\\, V \\eta \\cos\\varphi}']],
    work: 'I_FL = P_out/(sqrt(3)*V_LL*eta_m*pf)   -> A\nI_FL < I_set',
    note: 'Starting current can be six to eight times higher; check the breaker curve and the voltage dip.'
  },
  {
    id: 'rc-filter', discipline: 'electrical', title: 'RC low-pass filter', blurb: 'Cut-off frequency and attenuation at one frequency', tags: ['filter'],
    about: 'First-order passive filter driven by a low source impedance.',
    given: 'R_1 = 10 kohm\nC_1 = 10 nF\nf_s = 10 kHz',
    formulas: [['Cut-off', 'f_c = \\frac{1}{2\\pi R C}'], ['Gain', '|H| = \\frac{1}{\\sqrt{1 + (f/f_c)^2}}']],
    work: 'f_c = 1/(2*pi*R_1*C_1)   -> kHz\nratio = f_s/f_c\ngain = 1/sqrt(1 + ratio^2)\ngain_dB = 20*log10(gain)',
    note: 'The load must be much larger than R, or the cut-off and the gain shift.'
  },
  {
    id: 'pf-correction', discipline: 'electrical', title: 'Power factor correction', blurb: 'Capacitor bank rating to reach a target power factor', tags: ['power'],
    about: 'Reactive power a capacitor bank must supply for a steady load.',
    given: 'P_L = 100 kW\npf_1 = 0.75\npf_2 = 0.95',
    formulas: [['Capacitor rating', 'Q_c = P(\\tan\\varphi_1 - \\tan\\varphi_2)']],
    work: 'S_1 = P_L/pf_1   -> kVA\nS_2 = P_L/pf_2   -> kVA\nQ_1 = P_L*sqrt(1/pf_1^2 - 1)   -> kVA\nQ_2 = P_L*sqrt(1/pf_2^2 - 1)   -> kVA\nQ_c = Q_1 - Q_2   -> kVA   # rating in kvar',
    note: 'Check for resonance with harmonics, and do not overcorrect at light load.'
  },
  // ------------------------------------------------------------------ chemical
  {
    id: 'pipe-drop', discipline: 'chemical', title: 'Pipe pressure drop', blurb: 'Reynolds number, friction factor and pressure loss for water', tags: ['piping'],
    about: 'Turbulent flow in a straight steel pipe, Darcy–Weisbach with the Swamee–Jain friction factor.',
    given: 'Q = 10 m^3/h\nD = 52.5 mm\nL_p = 100 m\nrho = 997 kg/m^3\nmu = 0.89 mPa*s\neps = 0.045 mm',
    formulas: [['Friction factor', 'f = \\frac{0.25}{\\left[\\log_{10}\\left(\\frac{\\varepsilon}{3.7D} + \\frac{5.74}{Re^{0.9}}\\right)\\right]^2}'], ['Pressure drop', '\\Delta p = f \\frac{L}{D} \\frac{\\rho v^2}{2}']],
    work: 'v = Q/(pi*D^2/4)   -> m/s\nRe = rho*v*D/mu\nRe > 5000\nf_D = 0.25/log10(eps/(3.7*D) + 5.74/Re^0.9)^2\ndp = f_D*(L_p/D)*rho*v^2/2   -> kPa',
    note: 'Add fittings, valves and height. The friction formula holds for turbulent flow only.'
  },
  {
    id: 'exchanger', discipline: 'chemical', title: 'Heat exchanger area', blurb: 'Counterflow exchanger by log mean temperature difference', tags: ['heat-transfer'],
    about: 'Area needed to cool a hot water stream in counterflow.',
    given: 'm_h = 2 kg/s\nc_p = 4.18 kJ/(kg*K)\nTh_in = 90 degC\nTh_out = 60 degC\nTc_in = 20 degC\nTc_out = 45 degC\nU_o = 850 W/(m^2*K)',
    formulas: [['Log mean difference', '\\Delta T_{lm} = \\frac{\\Delta T_1 - \\Delta T_2}{\\ln(\\Delta T_1/\\Delta T_2)}'], ['Area', 'A = \\frac{\\dot Q}{U \\Delta T_{lm}}']],
    work: 'dT_h = Th_in - Th_out\nQ_h = m_h*c_p*dT_h   -> kW\ndT_1 = Th_in - Tc_out\ndT_2 = Th_out - Tc_in\ndT_lm = (dT_1 - dT_2)/ln(dT_1/dT_2)\nA_o = Q_h/(U_o*dT_lm)   -> m^2',
    note: 'Correct the mean difference for the real flow pattern, and allow for fouling.'
  },
  {
    id: 'cstr', discipline: 'chemical', title: 'Stirred tank reactor volume', blurb: 'First-order reaction to a target conversion', tags: ['reactor'],
    about: 'Steady, well-mixed, isothermal tank with a first-order reaction in the liquid phase.',
    given: 'Q = 2 m^3/h\nk_r = 0.5 / hour\nX = 0.8',
    formulas: [['Volume', 'V = \\frac{Q X}{k (1 - X)}']],
    work: 'V_r = Q*X/(k_r*(1 - X))   -> m^3\nt_res = V_r/Q   -> hour\nV_pfr = -Q/k_r*ln(1 - X)   -> m^3   # plug flow, to compare',
    note: 'Rate constants depend strongly on temperature; check the heat balance of the reactor.'
  },
  {
    id: 'dilution', discipline: 'chemical', title: 'Dilution of a stock solution', blurb: 'Volume of stock and of solvent for a target concentration', tags: ['lab'],
    about: 'Preparing a weaker solution from a concentrated one.',
    given: 'C_1 = 12 mol/L\nC_2 = 0.5 mol/L\nV_2 = 2 L',
    formulas: [['Dilution', 'C_1 V_1 = C_2 V_2']],
    work: 'V_1 = C_2*V_2/C_1   -> mL\nV_s = V_2 - V_1   -> mL',
    note: 'Add acid to water, never water to acid. Volumes are not exactly additive for concentrated solutions: fill to the mark.'
  }
];

export const EXAMPLES: Example[] = S.map((s) => ({
  ...s,
  blocks: () => [
    txt(s.about),
    makeBlock('section', { title: 'Inputs' }),
    makeBlock('calc', { source: s.given }),
    makeBlock('section', { title: 'Calculation' }),
    ...s.formulas.map(([label, latex]) => makeBlock('equation', { latex, label, numbered: true })),
    makeBlock('calc', { source: s.work }),
    makeBlock('section', { title: 'Before you rely on it' }),
    makeBlock('callout', { type: 'verify', text: s.note })
  ]
}));
