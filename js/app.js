/**
 * Main UI & animation controller for SCR Motor Speed Control 3D simulation.
 */

import * as circuitData from './circuit-data.js';
import { createSimulation } from './simulation.js';
import { createBreadboardScene } from './scene3d.js';
import { createOscilloscope } from './scope.js';

const MOBILE_BREAKPOINT = 720;

const { COMPONENTS, WIRING_STEPS } = circuitData;
const TOTAL_STEPS = Array.isArray(WIRING_STEPS) ? WIRING_STEPS.length : 0;

// DOM references
const viewport = document.getElementById('viewport');
const statusDot = document.getElementById('status-dot');
const btnPower = document.getElementById('btn-power');
const powerLabel = document.getElementById('power-label');
const btnScope = document.getElementById('btn-scope');
const btnReset = document.getElementById('btn-reset');

const scopePanel = document.getElementById('scope-panel');
const scopeCanvas = document.getElementById('scope-canvas');
const chipChA = document.getElementById('chip-cha');
const chipChB = document.getElementById('chip-chb');
const chipGate = document.getElementById('chip-gate');
const readoutRpm = document.getElementById('readout-rpm');
const readoutAlpha = document.getElementById('readout-alpha');
const readoutVg = document.getElementById('readout-vg');

const btnPrev = document.getElementById('btn-prev');
const btnNext = document.getElementById('btn-next');
const btnAll = document.getElementById('btn-all');
const stepLabel = document.getElementById('step-label');

const potSlider = document.getElementById('pot-slider');
const potPct = document.getElementById('pot-pct');
const dockRpm = document.getElementById('dock-rpm');

const partPill = document.getElementById('part-pill');
const partPillText = document.getElementById('part-pill-text');
const btnClosePart = document.getElementById('btn-close-part');

// Application state
const state = {
  powerOn: true,
  potValue: 0.65,
  showAll: true,
  currentStep: TOTAL_STEPS || 1,
  scopeOpen: window.innerWidth > MOBILE_BREAKPOINT,
  showChA: true,
  showChB: false,
  showGate: false,
  selectedId: null,
  motorAngleRad: 0,
};

// Initialize simulation, scope, and 3D scene
const sim = createSimulation();
const scope = createOscilloscope(scopeCanvas);
const scene = createBreadboardScene(viewport, circuitData, {
  onSelectPart(partId) {
    state.selectedId = partId || null;
    updatePartPill();
  },
});

function formatStepText(stepObj, stepNum) {
  if (!stepObj) return `Step ${stepNum} / ${TOTAL_STEPS}`;
  const raw = stepObj.title || stepObj.label || stepObj.instruction || stepObj.action || stepObj.text || '';
  return raw ? `${stepNum} / ${TOTAL_STEPS} · ${raw}` : `${stepNum} / ${TOTAL_STEPS}`;
}

function formatPartInfo(partId) {
  if (!partId || !Array.isArray(COMPONENTS)) return '';
  const comp = COMPONENTS.find((c) => c.id === partId);
  if (!comp) return partId;
  const value = comp.value || comp.partNumber || comp.label || '';
  const pins = Array.isArray(comp.pins) && comp.pins.length
    ? comp.pins
        .map((p) => {
          const hole = typeof p.hole === 'string' ? p.hole.replace(/^ext_/, '') : '';
          return p.name ? `${p.name}:${hole}` : hole;
        })
        .filter(Boolean)
        .join(', ')
    : '';
  return [comp.id, value, pins].filter(Boolean).join(' · ');
}

function updatePartPill() {
  if (!state.selectedId) {
    partPill.hidden = true;
    return;
  }
  const text = formatPartInfo(state.selectedId);
  partPillText.textContent = text;
  partPill.hidden = !text;
}

function syncPowerUI() {
  btnPower.classList.toggle('is-on', state.powerOn);
  btnPower.setAttribute('aria-pressed', String(state.powerOn));
  powerLabel.textContent = state.powerOn ? 'ON' : 'OFF';
  statusDot.classList.toggle('is-on', state.powerOn);
}

function syncScopeUI() {
  scopePanel.classList.toggle('is-hidden', !state.scopeOpen);
  btnScope.classList.toggle('is-active', state.scopeOpen);
  btnScope.setAttribute('aria-pressed', String(state.scopeOpen));

  chipChA.classList.toggle('is-active', state.showChA);
  chipChA.setAttribute('aria-pressed', String(state.showChA));
  chipChB.classList.toggle('is-active', state.showChB);
  chipChB.setAttribute('aria-pressed', String(state.showChB));
  chipGate.classList.toggle('is-active', state.showGate);
  chipGate.setAttribute('aria-pressed', String(state.showGate));

  if (state.scopeOpen) {
    scope.resize();
  }
}

function syncStepUI() {
  btnAll.classList.toggle('is-active', state.showAll);
  btnAll.setAttribute('aria-pressed', String(state.showAll));
  scene.setWireMode(state.showAll ? 'all' : 'step');

  if (state.showAll) {
    stepLabel.textContent = TOTAL_STEPS > 0 ? `All ${TOTAL_STEPS} steps wired` : 'All wired';
    btnPrev.disabled = TOTAL_STEPS === 0;
    btnNext.disabled = TOTAL_STEPS === 0;
  } else {
    const stepObj = Array.isArray(WIRING_STEPS) ? WIRING_STEPS[state.currentStep - 1] : null;
    stepLabel.textContent = formatStepText(stepObj, state.currentStep);
    btnPrev.disabled = state.currentStep <= 1;
    btnNext.disabled = state.currentStep >= TOTAL_STEPS;
  }
}

function syncPotUI() {
  const pct = Math.round(state.potValue * 100);
  potSlider.value = String(pct);
  potSlider.style.setProperty('--pct', `${pct}%`);
  potPct.textContent = `${pct}%`;
}

// Event listeners
btnPower.addEventListener('click', () => {
  state.powerOn = !state.powerOn;
  syncPowerUI();
});

btnScope.addEventListener('click', () => {
  state.scopeOpen = !state.scopeOpen;
  syncScopeUI();
});

btnReset.addEventListener('click', () => {
  scene.resetCamera();
});

chipChA.addEventListener('click', () => {
  state.showChA = !state.showChA;
  syncScopeUI();
});

chipChB.addEventListener('click', () => {
  state.showChB = !state.showChB;
  syncScopeUI();
});

chipGate.addEventListener('click', () => {
  state.showGate = !state.showGate;
  syncScopeUI();
});

btnPrev.addEventListener('click', () => {
  if (TOTAL_STEPS === 0) return;
  if (state.showAll) {
    state.showAll = false;
    state.currentStep = TOTAL_STEPS;
  } else if (state.currentStep > 1) {
    state.currentStep -= 1;
  }
  syncStepUI();
});

btnNext.addEventListener('click', () => {
  if (TOTAL_STEPS === 0) return;
  if (state.showAll) {
    state.showAll = false;
    state.currentStep = 1;
  } else if (state.currentStep < TOTAL_STEPS) {
    state.currentStep += 1;
  }
  syncStepUI();
});

btnAll.addEventListener('click', () => {
  state.showAll = !state.showAll;
  if (!state.showAll && state.currentStep < 1) {
    state.currentStep = 1;
  }
  syncStepUI();
});

potSlider.addEventListener('input', () => {
  state.potValue = Math.max(0, Math.min(1, Number(potSlider.value) / 100));
  syncPotUI();
});

btnClosePart.addEventListener('click', () => {
  state.selectedId = null;
  updatePartPill();
});

window.addEventListener('keydown', (e) => {
  if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
  if (e.key === 'ArrowLeft') {
    btnPrev.click();
  } else if (e.key === 'ArrowRight') {
    btnNext.click();
  } else if (e.key === 'Escape' && state.selectedId) {
    state.selectedId = null;
    updatePartPill();
  }
});

// Keep scope canvas crisp on resize
if (typeof ResizeObserver !== 'undefined') {
  const scopeRO = new ResizeObserver(() => {
    if (state.scopeOpen) scope.resize();
  });
  scopeRO.observe(scopeCanvas);
} else {
  window.addEventListener('resize', () => {
    if (state.scopeOpen) scope.resize();
  });
}

// Initial UI sync
syncPowerUI();
syncScopeUI();
syncStepUI();
syncPotUI();
updatePartPill();

// Animation loop
let lastTime = performance.now();
let lastHudUpdate = 0;

function animate(now) {
  requestAnimationFrame(animate);

  const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
  lastTime = now;

  const maxStep = state.showAll ? TOTAL_STEPS : state.currentStep;
  sim.step(dt, {
    powerOn: state.powerOn,
    potValue: state.potValue,
    maxStep,
  });
  const snap = sim.getState();

  // Integrate motor shaft rotation from RPM
  const rpm = Number.isFinite(snap.motorRpm) ? snap.motorRpm : 0;
  // Scaled angular speed so rotation reads smoothly on screen
  const angularSpeed = (rpm / 60) * Math.PI * 2 * 0.18;
  state.motorAngleRad += angularSpeed * dt;

  // Update 3D breadboard scene
  scene.update({
    powerOn: state.powerOn,
    potValue: state.potValue,
    currentStep: state.currentStep,
    showAll: state.showAll,
    motorAngleRad: state.motorAngleRad,
    scrConducting: Boolean(snap.scrConducting),
    activeFlow: Boolean(state.powerOn && snap.isComplete),
    selectedId: state.selectedId,
  });

  // Render oscilloscope if visible
  if (state.scopeOpen) {
    scope.render(snap, {
      showChA: state.showChA,
      showChB: state.showChB,
      showGate: state.showGate,
      powerOn: state.powerOn,
    });
  }

  // Throttle text readout updates (~12 Hz) for clean stability
  if (now - lastHudUpdate > 80) {
    lastHudUpdate = now;
    const roundedRpm = Math.round(rpm);
    readoutRpm.textContent = String(roundedRpm);
    dockRpm.textContent = `${roundedRpm} RPM`;

    const alpha = snap.firingAngleDeg;
    if (state.powerOn && snap.isComplete && Number.isFinite(alpha) && alpha < 179.5) {
      readoutAlpha.textContent = `${Math.round(alpha)}°`;
    } else {
      readoutAlpha.textContent = '--°';
    }

    const vg = Number.isFinite(snap.vPutGate) ? snap.vPutGate : 0;
    readoutVg.textContent = `${vg.toFixed(1)}V`;
  }
}

requestAnimationFrame(animate);
