/**
 * simulation.js
 * Physically grounded half-wave SCR motor speed control simulation.
 * Topology: TR1 (12V RMS AC, 50Hz) -> Motor (|| D1 1N4003) -> SCR (U1) -> GND
 * Trigger:  R1 (3.9k) + RV1 (10k) -> 2N6027 PUT (Q1) with 4.5V gate ref (BAT1 9V, R2=R3=10k)
 */

import { WIRING_STEPS } from './circuit-data.js';

const TOTAL_STEPS = WIRING_STEPS.length;
const TWO_PI = Math.PI * 2;
const SAMPLE_COUNT = 256;
const CYCLES_SHOWN = 2;

const V_RMS = 12.0;
const V_PEAK = V_RMS * Math.SQRT2; // ~16.97 V
const FREQ_HZ = 50.0;
const PERIOD_MS = 1000.0 / FREQ_HZ; // 20 ms
const TOTAL_TIME_MS = PERIOD_MS * CYCLES_SHOWN; // 40 ms

const R1_OHMS = 3900;
const RV1_OHMS = 10000;
const V_BAT = 9.0;
const R2_OHMS = 10000;
const R3_OHMS = 10000;

const V_PUT_GATE = V_BAT * (R3_OHMS / (R2_OHMS + R3_OHMS)); // 4.5 V
const V_PUT_OFFSET = 0.6; // anode-to-gate diode threshold
const V_PUT_TRIGGER = V_PUT_GATE + V_PUT_OFFSET; // 5.1 V

const V_SCR_ON = 0.9; // typical SCR forward on-state drop
const V_DIODE_DROP = 0.7; // 1N4003 freewheeling forward drop
const MAX_MOTOR_RPM = 1800;

// Maximum theoretical half-wave average motor voltage (used to normalize speed)
const MAX_AVG_MOTOR_V = (2 * V_PEAK - V_SCR_ON * Math.PI) / TWO_PI; // ~4.95 V

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

/**
 * Compute firing angle (in radians) for the resistive divider R1 + RV1
 * driving the 2N6027 PUT anode against the 4.5V gate reference.
 *
 * Returns null if the peak divider voltage never reaches V_PUT_TRIGGER.
 */
function computeFiringAngleRad(potValue) {
  const p = clamp(potValue, 0, 1);
  const rvActive = p * RV1_OHMS;
  const dividerRatio = rvActive / (R1_OHMS + rvActive);
  const vAnodePeak = V_PEAK * dividerRatio;

  if (vAnodePeak < V_PUT_TRIGGER) {
    return null; // Never triggers during half-cycle
  }
  const ratio = clamp(V_PUT_TRIGGER / vAnodePeak, 0, 1);
  return Math.asin(ratio); // radians in [0, pi/2]
}

export class CircuitSimulation {
  constructor() {
    this.vRms = V_RMS;
    this.freqHz = FREQ_HZ;
    this.vPutGate = V_PUT_GATE;
    this.sampleCount = SAMPLE_COUNT;

    this.scopeChA = new Float32Array(SAMPLE_COUNT); // Probe A: SCR Anode (MOTOR_LOW) wrt GND
    this.scopeChB = new Float32Array(SAMPLE_COUNT); // Motor voltage (vAc - vScrAnode)
    this.scopeGate = new Float32Array(SAMPLE_COUNT); // SCR gate trigger pulse
    this.scopeTimeMs = new Float32Array(SAMPLE_COUNT);

    for (let i = 0; i < SAMPLE_COUNT; i++) {
      this.scopeTimeMs[i] = (i / (SAMPLE_COUNT - 1)) * TOTAL_TIME_MS;
    }

    this.firingAngleDeg = 180;
    this.motorRpm = 0;
    this.motorNormSpeed = 0;
    this.scrConducting = false;
    this.diodeConducting = false;
    this.phaseRad = 0;
    this.isComplete = true;

    // Seed initial idle waveform
    this._recomputeWaveforms(false, 0.65);
  }

  _recomputeWaveforms(energized, potValue) {
    if (!energized) {
      this.scopeChA.fill(0);
      this.scopeChB.fill(0);
      this.scopeGate.fill(0);
      this.firingAngleDeg = 180;
      this.scrConducting = false;
      this.diodeConducting = false;
      return 0;
    }

    const alphaRad = computeFiringAngleRad(potValue);
    const willFire = alphaRad !== null;
    this.firingAngleDeg = willFire ? (alphaRad * 180) / Math.PI : 180;

    // Average positive motor voltage for half-wave phase control
    let vAvgMotor = 0;
    if (willFire) {
      vAvgMotor =
        (V_PEAK * (1 + Math.cos(alphaRad)) - V_SCR_ON * (Math.PI - alphaRad)) /
        TWO_PI;
      vAvgMotor = Math.max(0, vAvgMotor);
    }

    // Duration of gate trigger pulse (~6 degrees)
    const gatePulseWidth = (6 * Math.PI) / 180;
    // Brief inductive freewheeling window just past zero-crossing (~24 degrees)
    const flybackWidth = willFire ? (24 * Math.PI) / 180 : 0;

    for (let i = 0; i < SAMPLE_COUNT; i++) {
      const tMs = this.scopeTimeMs[i];
      const theta = ((tMs / PERIOD_MS) * TWO_PI) % TWO_PI;
      const vAc = V_PEAK * Math.sin(theta);

      let vScrAnode = vAc;
      let vMotor = 0;
      let vGate = 0;

      if (theta < Math.PI) {
        // Positive half-cycle
        if (willFire && theta >= alphaRad) {
          // SCR latched ON until AC crosses zero
          vScrAnode = V_SCR_ON;
          vMotor = Math.max(0, vAc - V_SCR_ON);

          if (theta < alphaRad + gatePulseWidth) {
            // PUT discharge pulse into SCR gate
            const u = (theta - alphaRad) / gatePulseWidth;
            vGate = 5.0 * Math.sin(u * Math.PI);
          }
        } else {
          // SCR OFF (forward blocking)
          vScrAnode = vAc;
          vMotor = 0;
        }
      } else {
        // Negative half-cycle: SCR reverse-biased / OFF
        const negTheta = theta - Math.PI;
        if (willFire && negTheta < flybackWidth) {
          // D1 freewheeling diode clamps inductive flyback across motor at -0.7V
          vMotor = -V_DIODE_DROP;
          vScrAnode = Math.max(-V_PEAK, vAc + V_DIODE_DROP);
        } else {
          vMotor = 0;
          vScrAnode = vAc;
        }
      }

      this.scopeChA[i] = vScrAnode;
      this.scopeChB[i] = vMotor;
      this.scopeGate[i] = vGate;
    }

    // Update instantaneous flags from visual phase
    const curTheta = this.phaseRad % TWO_PI;
    this.scrConducting = willFire && curTheta >= alphaRad && curTheta < Math.PI;
    this.diodeConducting =
      willFire && curTheta >= Math.PI && curTheta < Math.PI + flybackWidth;

    return vAvgMotor;
  }

  /**
   * Advance the simulation state.
   * @param {number} dt - elapsed seconds since last frame
   * @param {{ powerOn?: boolean, potValue?: number, maxStep?: number }} options
   */
  step(dt, options = {}) {
    const safeDt = clamp(Number.isFinite(dt) ? dt : 0, 0, 0.1);
    const powerOn = Boolean(options.powerOn);
    const potValue = clamp(
      Number.isFinite(options.potValue) ? options.potValue : 0.65,
      0,
      1
    );
    const maxStep =
      options.maxStep === undefined ? TOTAL_STEPS : options.maxStep;

    this.isComplete = maxStep >= TOTAL_STEPS;
    const energized = powerOn && this.isComplete;

    // Advance slowed visual AC phase (~1.2 Hz visual strobe) for SCR/diode animation
    if (energized) {
      this.phaseRad = (this.phaseRad + safeDt * TWO_PI * 1.2) % TWO_PI;
    } else {
      this.phaseRad = 0;
    }

    const vAvgMotor = this._recomputeWaveforms(energized, potValue);

    // Target speed proportional to average positive motor voltage
    const targetNorm = energized
      ? clamp(vAvgMotor / MAX_AVG_MOTOR_V, 0, 1)
      : 0;
    const targetRpm = targetNorm * MAX_MOTOR_RPM;

    // First-order motor inertia (spools up slightly faster than coast-down)
    const tau = targetRpm > this.motorRpm ? 0.28 : 0.55;
    const alpha = 1 - Math.exp(-safeDt / tau);
    this.motorRpm += (targetRpm - this.motorRpm) * alpha;
    if (!energized && this.motorRpm < 1.5) {
      this.motorRpm = 0;
    }
    this.motorNormSpeed = clamp(this.motorRpm / MAX_MOTOR_RPM, 0, 1);

    return this.getState();
  }

  getState() {
    return {
      vRms: this.vRms,
      freqHz: this.freqHz,
      firingAngleDeg: this.firingAngleDeg,
      vPutGate: this.vPutGate,
      motorRpm: this.motorRpm,
      motorNormSpeed: this.motorNormSpeed,
      scrConducting: this.scrConducting,
      diodeConducting: this.diodeConducting,
      phaseRad: this.phaseRad,
      scopeChA: this.scopeChA,
      scopeChB: this.scopeChB,
      scopeGate: this.scopeGate,
      scopeTimeMs: this.scopeTimeMs,
      sampleCount: this.sampleCount,
      isComplete: this.isComplete,
    };
  }
}

export function createSimulation() {
  return new CircuitSimulation();
}
