// Reference data shipped with UniNote. ONLY non-licensed data:
//  • CODATA 2018 / SI-defined physical constants (public, exact or recommended values).
//  • A small set of generic textbook values, clearly labelled "verify before use".
// No proprietary material or fluid databases.
import type { PropertyCardData } from '../../types';

export const REF_NOTE = 'Reference values — verify for your design';

export interface RefSet {
  id: string;
  group: 'Physical constants' | 'Generic textbook values (verify before use)';
  label: string;
  sub: string;
  data: PropertyCardData;
}

export const REFERENCE_SETS: RefSet[] = [
  {
    id: 'codata',
    group: 'Physical constants',
    label: 'Physical constants',
    sub: 'CODATA 2018, SI exact where defined',
    data: {
      name: 'phys',
      title: 'Physical constants',
      category: 'other',
      reference: 'CODATA 2018 recommended values; SI 2019 defining constants are exact',
      note: REF_NOTE,
      props: [
        { key: 'g_n', label: 'Standard acceleration of gravity (exact)', value: '9.80665 m/s^2' },
        { key: 'c', label: 'Speed of light in vacuum (exact)', value: '299792458 m/s' },
        { key: 'h', label: 'Planck constant (exact)', value: '6.62607015e-34 J*s' },
        { key: 'k_B', label: 'Boltzmann constant (exact)', value: '1.380649e-23 J/K' },
        { key: 'N_A', label: 'Avogadro constant (exact)', value: '6.02214076e23 mol^-1' },
        { key: 'R', label: 'Molar gas constant (exact)', value: '8.314462618 J/(mol*K)' },
        { key: 'sigma', label: 'Stefan–Boltzmann constant', value: '5.670374419e-8 W/(m^2*K^4)' },
        { key: 'e', label: 'Elementary charge (exact)', value: '1.602176634e-19 C' },
        { key: 'epsilon_0', label: 'Vacuum electric permittivity', value: '8.8541878128e-12 F/m' },
        { key: 'mu_0', label: 'Vacuum magnetic permeability', value: '1.25663706212e-6 N/A^2' },
        { key: 'p_atm', label: 'Standard atmosphere (exact)', value: '101325 Pa' },
        { key: 'T_abs', label: 'Absolute zero', value: '-273.15 degC' }
      ]
    }
  },
  {
    id: 'water20',
    group: 'Generic textbook values (verify before use)',
    label: 'Water at 20 °C',
    sub: 'Liquid, 1 atm',
    data: {
      name: 'water', title: 'Water at 20 °C (generic)', category: 'fluid', note: REF_NOTE,
      reference: 'Generic textbook values, 1 atm',
      props: [
        { key: 'rho', label: 'Density', value: '998.2 kg/m^3' },
        { key: 'c_p', label: 'Specific heat', value: '4.182 kJ/(kg*K)' },
        { key: 'mu', label: 'Dynamic viscosity', value: '1.002 mPa*s' },
        { key: 'nu', label: 'Kinematic viscosity', value: '1.004e-6 m^2/s' },
        { key: 'k', label: 'Thermal conductivity', value: '0.598 W/(m*K)' },
        { key: 'p_v', label: 'Vapour pressure', value: '2.339 kPa' }
      ]
    }
  },
  {
    id: 'water25',
    group: 'Generic textbook values (verify before use)',
    label: 'Water at 25 °C',
    sub: 'Liquid, 1 atm',
    data: {
      name: 'water', title: 'Water at 25 °C (generic)', category: 'fluid', note: REF_NOTE,
      reference: 'Generic textbook values, 1 atm',
      props: [
        { key: 'rho', label: 'Density', value: '997.0 kg/m^3' },
        { key: 'c_p', label: 'Specific heat', value: '4.181 kJ/(kg*K)' },
        { key: 'mu', label: 'Dynamic viscosity', value: '0.890 mPa*s' },
        { key: 'nu', label: 'Kinematic viscosity', value: '0.893e-6 m^2/s' },
        { key: 'k', label: 'Thermal conductivity', value: '0.607 W/(m*K)' },
        { key: 'p_v', label: 'Vapour pressure', value: '3.169 kPa' }
      ]
    }
  },
  {
    id: 'air20',
    group: 'Generic textbook values (verify before use)',
    label: 'Air at 20 °C',
    sub: 'Dry air, 1 atm',
    data: {
      name: 'air', title: 'Air at 20 °C (generic)', category: 'fluid', note: REF_NOTE,
      reference: 'Generic textbook values, dry air at 1 atm',
      props: [
        { key: 'rho', label: 'Density', value: '1.204 kg/m^3' },
        { key: 'c_p', label: 'Specific heat', value: '1.005 kJ/(kg*K)' },
        { key: 'mu', label: 'Dynamic viscosity', value: '18.2 uPa*s' },
        { key: 'nu', label: 'Kinematic viscosity', value: '15.1e-6 m^2/s' },
        { key: 'k', label: 'Thermal conductivity', value: '0.0257 W/(m*K)' },
        { key: 'R_s', label: 'Specific gas constant', value: '287.05 J/(kg*K)' }
      ]
    }
  },
  {
    id: 'steel',
    group: 'Generic textbook values (verify before use)',
    label: 'Structural steel (typical)',
    sub: 'Carbon steel, room temperature',
    data: {
      name: 'steel', title: 'Structural steel (typical)', category: 'material', note: REF_NOTE,
      reference: 'Typical textbook values for carbon structural steel',
      props: [
        { key: 'E', label: 'Young’s modulus', value: '200 GPa' },
        { key: 'nu', label: 'Poisson’s ratio', value: '0.3' },
        { key: 'rho', label: 'Density', value: '7850 kg/m^3' },
        { key: 'alpha', label: 'Thermal expansion coefficient', value: '12e-6 1/K' }
      ]
    }
  }
];
