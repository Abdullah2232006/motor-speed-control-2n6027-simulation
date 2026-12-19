/**
 * circuit-data.js
 * Half-wave SCR motor speed control triggered by a 2N6027 PUT.
 * Schematic source: Screenshot 2026-12-19 131058.png
 */

export const BREADBOARD = {
  rows: 30,
  cols: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'],
  pitch: 0.32,
  gapWidth: 0.42,
  railOffset: 0.72,
  topY: 0.42,
};

const ROW_CENTER = (BREADBOARD.rows + 1) / 2;
const HALF_GAP_OFFSET = BREADBOARD.gapWidth / 2 + BREADBOARD.pitch / 2;

const COL_Z = {};
['e', 'd', 'c', 'b', 'a'].forEach((col, i) => {
  COL_Z[col] = -(HALF_GAP_OFFSET + i * BREADBOARD.pitch);
});
['f', 'g', 'h', 'i', 'j'].forEach((col, i) => {
  COL_Z[col] = HALF_GAP_OFFSET + i * BREADBOARD.pitch;
});

const RAIL_Z = {
  rail_top_neg: COL_Z.a - BREADBOARD.railOffset,
  rail_top_pos: COL_Z.a - BREADBOARD.railOffset - BREADBOARD.pitch,
  rail_bot_pos: COL_Z.j + BREADBOARD.railOffset,
  rail_bot_neg: COL_Z.j + BREADBOARD.railOffset + BREADBOARD.pitch,
};

/**
 * Off-board anchor coordinates (in scene world units) neatly positioned
 * around the breadboard so jumper wires do not overlap on-board parts.
 */
const EXTERNAL_ANCHORS = {
  ext_tr1_top: { x: -6.2, y: 0.78, z: -2.05 },
  ext_tr1_ct: { x: -6.2, y: 0.78, z: -2.65 },
  ext_bat_pos: { x: -1.45, y: 0.85, z: 4.5 },
  ext_bat_neg: { x: -2.25, y: 0.85, z: 4.5 },
  ext_motor_pos: { x: 6.15, y: 0.85, z: 1.45 },
  ext_motor_neg: { x: 6.15, y: 0.85, z: 0.4 },
};

/**
 * Convert a breadboard hole ID or external anchor ID into exact { x, y, z }.
 * Supported formats:
 *  - 'a1'..'j30'
 *  - 'rail_top_pos_1'..'rail_top_pos_25'
 *  - 'rail_top_neg_1'..'rail_top_neg_25'
 *  - 'rail_bot_pos_1'..'rail_bot_pos_25'
 *  - 'rail_bot_neg_1'..'rail_bot_neg_25'
 *  - 'ext_tr1_top', 'ext_tr1_ct', 'ext_bat_pos', 'ext_bat_neg',
 *    'ext_motor_pos', 'ext_motor_neg'
 */
export function holeToWorld(holeId) {
  if (EXTERNAL_ANCHORS[holeId]) {
    const p = EXTERNAL_ANCHORS[holeId];
    return { x: p.x, y: p.y, z: p.z };
  }

  const railMatch = holeId.match(/^(rail_(?:top|bot)_(?:pos|neg))_(\d+)$/);
  if (railMatch) {
    const railName = railMatch[1];
    const index = Number(railMatch[2]);
    if (index < 1 || index > 25) {
      throw new Error(`Invalid rail hole index in "${holeId}"`);
    }
    return {
      x: (index - 13) * BREADBOARD.pitch,
      y: BREADBOARD.topY,
      z: RAIL_Z[railName],
    };
  }

  const colMatch = holeId.match(/^([a-j])(\d+)$/);
  if (colMatch) {
    const col = colMatch[1];
    const row = Number(colMatch[2]);
    if (row < 1 || row > BREADBOARD.rows) {
      throw new Error(`Invalid breadboard row in "${holeId}"`);
    }
    return {
      x: (row - ROW_CENTER) * BREADBOARD.pitch,
      y: BREADBOARD.topY,
      z: COL_Z[col],
    };
  }

  throw new Error(`Unknown holeId: "${holeId}"`);
}

export const NETS = {
  AC_TOP: {
    id: 'AC_TOP',
    label: '12V AC Secondary Top',
    color: '#dc2626',
  },
  GND: {
    id: 'GND',
    label: 'Ground (TR1 CT / BAT1−)',
    color: '#1e293b',
  },
  BAT_POS: {
    id: 'BAT_POS',
    label: '+9V DC (BAT1+)',
    color: '#ea580c',
  },
  R1_RV1: {
    id: 'R1_RV1',
    label: 'R1–RV1 Junction',
    color: '#ca8a04',
  },
  PUT_ANODE: {
    id: 'PUT_ANODE',
    label: 'PUT Anode (RV1 Wiper)',
    color: '#16a34a',
  },
  PUT_GATE: {
    id: 'PUT_GATE',
    label: 'PUT Gate Ref (4.5V DC)',
    color: '#7c3aed',
  },
  SCR_GATE: {
    id: 'SCR_GATE',
    label: 'SCR Gate Trigger',
    color: '#0891b2',
  },
  MOTOR_LOW: {
    id: 'MOTOR_LOW',
    label: 'SCR Anode / Probe A',
    color: '#2563eb',
  },
};

export const COMPONENTS = [
  {
    id: 'TR1',
    type: 'transformer',
    label: 'TR1',
    value: '12V AC CT',
    partNumber: 'TRAN-2P3S',
    step: 1,
    color: '#475569',
    pins: [
      { name: 'SEC_TOP', hole: 'ext_tr1_top', net: 'AC_TOP' },
      { name: 'CT', hole: 'ext_tr1_ct', net: 'GND' },
    ],
  },
  {
    id: 'BAT1',
    type: 'battery',
    label: 'BAT1',
    value: '9V DC',
    partNumber: '9V Battery',
    step: 3,
    color: '#1d4ed8',
    pins: [
      { name: 'pos', hole: 'ext_bat_pos', net: 'BAT_POS' },
      { name: 'neg', hole: 'ext_bat_neg', net: 'GND' },
    ],
  },
  {
    id: 'R1',
    type: 'resistor',
    label: 'R1',
    value: '3.9kΩ',
    partNumber: '1/4W Axial',
    step: 4,
    color: '#d6b48c',
    pins: [
      { name: '1', hole: 'a4', net: 'AC_TOP' },
      { name: '2', hole: 'a8', net: 'R1_RV1' },
    ],
  },
  {
    id: 'RV1',
    type: 'potentiometer',
    label: 'RV1',
    value: '10kΩ',
    partNumber: 'Linear Pot',
    step: 6,
    color: '#2563eb',
    pins: [
      { name: 'top', hole: 'f6', net: 'R1_RV1' },
      { name: 'wiper', hole: 'f7', net: 'PUT_ANODE' },
      { name: 'bottom', hole: 'f8', net: 'GND' },
    ],
  },
  {
    id: 'R2',
    type: 'resistor',
    label: 'R2',
    value: '10kΩ',
    partNumber: '1/4W Axial',
    step: 9,
    color: '#d6b48c',
    pins: [
      { name: '1', hole: 'j9', net: 'BAT_POS' },
      { name: '2', hole: 'j12', net: 'PUT_GATE' },
    ],
  },
  {
    id: 'R3',
    type: 'resistor',
    label: 'R3',
    value: '10kΩ',
    partNumber: '1/4W Axial',
    step: 10,
    color: '#d6b48c',
    pins: [
      { name: '1', hole: 'i12', net: 'PUT_GATE' },
      { name: '2', hole: 'i15', net: 'GND' },
    ],
  },
  {
    id: 'Q1',
    type: 'put',
    label: 'Q1',
    value: '2N6027',
    partNumber: '2N6027 PUT (TO-92)',
    step: 11,
    color: '#1f2937',
    // Real TO-92 flat-face-facing-you pinout: 1=A (left), 2=G (center), 3=K (right)
    pins: [
      { name: 'A', hole: 'c14', net: 'PUT_ANODE' },
      { name: 'G', hole: 'c15', net: 'PUT_GATE' },
      { name: 'K', hole: 'c16', net: 'SCR_GATE' },
    ],
  },
  {
    id: 'U1',
    type: 'scr',
    label: 'U1',
    value: 'TIC106 / BT151',
    partNumber: 'SCR (TO-220)',
    step: 14,
    color: '#111827',
    // Real TO-220 front-facing pinout (tab away): 1=K (left), 2=A (center/tab), 3=G (right)
    pins: [
      { name: 'K', hole: 'c21', net: 'GND' },
      { name: 'A', hole: 'c22', net: 'MOTOR_LOW' },
      { name: 'G', hole: 'c23', net: 'SCR_GATE' },
    ],
  },
  {
    id: 'D1',
    type: 'diode',
    label: 'D1',
    value: '1N4003',
    partNumber: '1N4003 Diode',
    step: 16,
    color: '#1f2937',
    pins: [
      { name: 'anode', hole: 'h22', net: 'MOTOR_LOW' },
      { name: 'cathode', hole: 'h26', net: 'AC_TOP' },
    ],
  },
  {
    id: 'MOTOR',
    type: 'motor',
    label: 'M1',
    value: 'DC Motor',
    partNumber: '12V Brushed DC',
    step: 18,
    color: '#64748b',
    pins: [
      { name: 'pos', hole: 'ext_motor_pos', net: 'AC_TOP' },
      { name: 'neg', hole: 'ext_motor_neg', net: 'MOTOR_LOW' },
    ],
  },
];

export const WIRES = [
  {
    id: 'w_tr1_top',
    step: 1,
    from: 'ext_tr1_top',
    to: 'rail_top_pos_1',
    net: 'AC_TOP',
    color: '#dc2626',
    label: 'TR1 Top → Top(+)',
    arcHeight: 0.72,
  },
  {
    id: 'w_tr1_ct',
    step: 1,
    from: 'ext_tr1_ct',
    to: 'rail_top_neg_1',
    net: 'GND',
    color: '#1e293b',
    label: 'TR1 CT → Top(−)',
    arcHeight: 0.56,
  },
  {
    id: 'w_gnd_link',
    step: 2,
    from: 'rail_top_neg_2',
    to: 'rail_bot_neg_2',
    net: 'GND',
    color: '#1e293b',
    label: 'Top(−) → Bot(−)',
    arcHeight: 0.95,
  },
  {
    id: 'w_bat_pos',
    step: 3,
    from: 'ext_bat_pos',
    to: 'rail_bot_pos_8',
    net: 'BAT_POS',
    color: '#ea580c',
    label: 'BAT1(+) → Bot(+)',
    arcHeight: 0.65,
  },
  {
    id: 'w_bat_neg',
    step: 3,
    from: 'ext_bat_neg',
    to: 'rail_bot_neg_7',
    net: 'GND',
    color: '#1e293b',
    label: 'BAT1(−) → Bot(−)',
    arcHeight: 0.55,
  },
  {
    id: 'w_ac_r1',
    step: 5,
    from: 'rail_top_pos_3',
    to: 'b4',
    net: 'AC_TOP',
    color: '#dc2626',
    label: 'Top(+) → b4',
    arcHeight: 0.55,
  },
  {
    id: 'w_r1_rv1',
    step: 7,
    from: 'c8',
    to: 'g6',
    net: 'R1_RV1',
    color: '#ca8a04',
    label: 'c8 → g6',
    arcHeight: 0.58,
  },
  {
    id: 'w_rv1_gnd',
    step: 8,
    from: 'j8',
    to: 'rail_bot_neg_6',
    net: 'GND',
    color: '#1e293b',
    label: 'j8 → Bot(−)',
    arcHeight: 0.52,
  },
  {
    id: 'w_bat_r2',
    step: 9,
    from: 'rail_bot_pos_9',
    to: 'h9',
    net: 'BAT_POS',
    color: '#ea580c',
    label: 'Bot(+) → h9',
    arcHeight: 0.52,
  },
  {
    id: 'w_r3_gnd',
    step: 10,
    from: 'j15',
    to: 'rail_bot_neg_14',
    net: 'GND',
    color: '#1e293b',
    label: 'j15 → Bot(−)',
    arcHeight: 0.5,
  },
  {
    id: 'w_rv1_q1a',
    step: 12,
    from: 'h7',
    to: 'd14',
    net: 'PUT_ANODE',
    color: '#16a34a',
    label: 'h7 → d14',
    arcHeight: 0.72,
  },
  {
    id: 'w_ref_q1g',
    step: 13,
    from: 'g12',
    to: 'd15',
    net: 'PUT_GATE',
    color: '#7c3aed',
    label: 'g12 → d15',
    arcHeight: 0.62,
  },
  {
    id: 'w_u1_gnd',
    step: 14,
    from: 'a21',
    to: 'rail_top_neg_18',
    net: 'GND',
    color: '#1e293b',
    label: 'a21 → Top(−)',
    arcHeight: 0.55,
  },
  {
    id: 'w_q1k_u1g',
    step: 15,
    from: 'e16',
    to: 'e23',
    net: 'SCR_GATE',
    color: '#0891b2',
    label: 'e16 → e23',
    arcHeight: 0.66,
  },
  {
    id: 'w_scr_d1',
    step: 16,
    from: 'e22',
    to: 'f22',
    net: 'MOTOR_LOW',
    color: '#2563eb',
    label: 'e22 → f22',
    arcHeight: 0.42,
  },
  {
    id: 'w_ac_d1',
    step: 17,
    from: 'rail_top_pos_22',
    to: 'f26',
    net: 'AC_TOP',
    color: '#dc2626',
    label: 'Top(+) → f26',
    arcHeight: 0.96,
  },
  {
    id: 'w_motor_pos',
    step: 18,
    from: 'j26',
    to: 'ext_motor_pos',
    net: 'AC_TOP',
    color: '#dc2626',
    label: 'j26 → M1(+)',
    arcHeight: 0.62,
  },
  {
    id: 'w_motor_neg',
    step: 18,
    from: 'j22',
    to: 'ext_motor_neg',
    net: 'MOTOR_LOW',
    color: '#2563eb',
    label: 'j22 → M1(−)',
    arcHeight: 0.72,
  },
];

export const WIRING_STEPS = [
  { step: 1, title: 'TR1 (12V AC) → Top rails: Top(+), Top(−)' },
  { step: 2, title: 'Link GND rails: Top(−)2 → Bot(−)2' },
  { step: 3, title: 'BAT1 (9V) → Bot(+)8, Bot(−)7' },
  { step: 4, title: 'Place R1 (3.9kΩ): a4 → a8' },
  { step: 5, title: 'Jumper Top(+)3 → b4' },
  { step: 6, title: 'Place RV1 (10kΩ): f6 · f7 · f8' },
  { step: 7, title: 'Jumper R1 → RV1 top: c8 → g6' },
  { step: 8, title: 'Jumper RV1 bot → GND: j8 → Bot(−)6' },
  { step: 9, title: 'Place R2 (10kΩ): j9 → j12 & Bot(+)9 → h9' },
  { step: 10, title: 'Place R3 (10kΩ): i12 → i15 & j15 → Bot(−)14' },
  { step: 11, title: 'Place Q1 (2N6027): c14(A) · c15(G) · c16(K)' },
  { step: 12, title: 'Jumper RV1 wiper → Q1 A: h7 → d14' },
  { step: 13, title: 'Jumper R2/R3 → Q1 G: g12 → d15' },
  { step: 14, title: 'Place U1 (SCR): c21(K) · c22(A) · c23(G) & a21 → Top(−)18' },
  { step: 15, title: 'Jumper Q1 K → U1 G: e16 → e23' },
  { step: 16, title: 'Place D1 (1N4003): h22(A) → h26(K) & e22 → f22' },
  { step: 17, title: 'Jumper AC_TOP → D1 K: Top(+)22 → f26' },
  { step: 18, title: 'Connect Motor M1: j26(+) · j22(−)' },
];
