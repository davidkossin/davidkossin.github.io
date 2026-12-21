// Charging-profile model for the battery charging lab.
// Each step solves the charger/cell circuit and integrates state of charge.
// Voltages are terminal voltages while charging (open-circuit voltage plus internal losses),
// which is what a charger measures. Current is in C-rate (1C = capacity in Ah, in amps).

export const CHEM = {
  liion: {
    id: 'liion', name: 'Lithium-ion', sub: 'NMC / graphite',
    cells: 1, icc: 0.5, iend: 0.03, vmax: 4.20, vAxis: [2.9, 4.4], ccv: true,
    // Open-circuit voltage of an NMC/graphite cell
    ocv(s) { return 3.05 + 0.50 * sig(s, 30, 0.03) + 0.30 * s + 0.22 * s * s + 0.20 * Math.pow(s, 12); },
    // Internal resistance + charge-transfer and diffusion polarization (ohm per unit C-rate)
    r(s) { return 0.16 + 0.15 + 0.55 * Math.pow(s, 4); },
  },
  lfp: {
    id: 'lfp', name: 'Lithium iron phosphate', sub: 'LFP / graphite',
    cells: 1, icc: 0.5, iend: 0.03, vmax: 3.65, vAxis: [2.4, 3.8], ccv: true,
    ocv(s) {
      return 2.80 + 0.42 * sig(s, 60, 0.02) + 0.08 * sig(s, 40, 0.20) + 0.05 * s
        + 0.10 * sig(s, 70, 0.955) + 0.35 * Math.pow(s, 40);
    },
    r(s) { return 0.12 + 0.08 + 0.30 * Math.pow(s, 10); },
  },
  nimh: {
    id: 'nimh', name: 'Nickel-metal hydride', sub: 'NiMH',
    cells: 1, icc: 0.5, trickle: 0.033, vAxis: [0.95, 1.6],
    ocv(s) { return 1.20 + 0.08 * sig(s, 25, 0.05) + 0.05 * s + 0.05 * sig(s, 30, 0.9); },
    r() { return 0.10; },
  },
  lead: {
    id: 'lead', name: 'Lead-acid', sub: '12 V, six cells',
    cells: 6, icc: 0.2, iend: 0.02, vmax: 14.4, vfloat: 13.6, vAxis: [11.4, 15.0],
    // Resting voltage of a 12 V lead-acid battery, about 11.8 V empty to 12.7 V full
    ocv(s) { return 11.7 + 1.02 * s; },
    r(s) { return 8.95 + 0.6 * s; },
  },
};

function sig(x, k, x0) { return 1 / (1 + Math.exp(-k * (x - x0))); }
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

// Fraction of the charging current that is stored rather than lost to side reactions.
export function efficiency(key, s, i) {
  if (key === 'nimh') {
    // Oxygen evolution at the positive electrode grows sharply as it fills.
    const x = Math.max(0, s - 0.80) / 0.20;
    return 1 / (1 + 12 * Math.pow(x, 4));
  }
  if (key === 'lead') {
    // Water electrolysis grows as the plates fill and the voltage rises.
    const x = Math.max(0, s - 0.70) / 0.30;
    return 1 - 0.55 * Math.pow(x, 2.2);
  }
  return 1;
}

export function simulate(key) {
  const c = CHEM[key];
  const dt = 1 / 3600;
  const out = [];
  let s = 0, t = 0, T = 25, phase = c.id === 'lead' ? 'bulk' : 'cc';
  let peak = 0, held = 0, sAbs = 0.8;
  const tail = { nimh: 0.5, lead: 0.6 };

  while (t < 40) {
    let i = 0, v = 0;
    const R = c.r(s);
    const vocv = c.ocv(s);

    if (c.ccv) {
      if (phase === 'cc') {
        i = c.icc; v = vocv + i * R;
        if (v >= c.vmax) phase = 'cv';
      }
      if (phase === 'cv') {
        v = c.vmax; i = Math.max(0, (c.vmax - vocv) / R);
        if (i <= c.iend && s > 0.9) phase = 'done';
      }
      if (phase === 'done') { i = 0; v = vocv; }
    } else if (key === 'nimh') {
      if (phase === 'cc') {
        i = c.icc;
        v = vocv + i * R + 0.025 * sig(s, 18, 0.86) - 0.006 * (T - 25);
      } else {
        i = c.trickle;
        v = vocv + i * R - 0.006 * (T - 25) - 0.01;
      }
    } else {
      if (phase === 'bulk') {
        i = c.icc; v = vocv + i * R;
        if (v >= c.vmax) { phase = 'absorption'; sAbs = s; }
      } else if (phase === 'absorption') {
        v = c.vmax;
        // Charge acceptance falls as the remaining lead sulfate is used up.
        i = Math.max(0, (c.vmax - vocv) / R) * Math.pow(Math.max(0, 1 - s) / Math.max(0.01, 1 - sAbs), 0.8) + 0.004;
        if (i <= c.iend) phase = 'float';
      } else {
        v = c.vfloat;
        i = clamp((c.vfloat - vocv) / R, 0.003, 0.02);
      }
    }

    const eta = efficiency(key, s, i);
    out.push({ t, soc: s, v, i, vocv, temp: T, phase, eta, r: R });
    if (phase === 'done') break;
    if (phase === 'trickle' || phase === 'float') {
      held += dt;
      if (held >= tail[key]) break;
    }

    s = clamp(s + eta * i * dt, 0, 1);

    if (key === 'nimh') {
      const side = 1 - eta;
      T += (7.0 * side * (i / c.icc) - 0.9 * (T - 25)) * dt;
      if (phase === 'cc') {
        peak = Math.max(peak, v);
        if (s > 0.9 && peak - v >= 0.005) phase = 'trickle';
      }
    }
    t += dt;
  }
  return out;
}
