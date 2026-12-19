import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const COLOR_BG = 0xf4f6f9;
const COLOR_ACCENT = 0x2563eb;
const COLOR_RING_ACTIVE = 0x2563eb;
const COLOR_RING_SELECT = 0x0ea5e9;

const RESISTOR_BAND_COLORS = {
  0: '#1c1917',
  1: '#78350f',
  2: '#dc2626',
  3: '#ea580c',
  4: '#eab308',
  5: '#16a34a',
  6: '#2563eb',
  7: '#7c3aed',
  8: '#6b7280',
  9: '#f8fafc',
};

const ENERGIZED_NET_COLORS = {
  AC_TOP: 0xf59e0b,
  MOTOR_LOW: 0x0ea5e9,
  SCR_GATE: 0x10b981,
  PUT_ANODE: 0x3b82f6,
  PUT_GATE: 0x6366f1,
  BAT_POS: 0xef4444,
  R1_RV1: 0xf97316,
  GND: 0x64748b,
};

const EXCLUDED_FLOW_NETS = new Set(['GND']);

function makeCanvasTexture(width, height, drawFn, opts = {}) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  drawFn(ctx, width, height);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = opts.anisotropy ?? 8;
  tex.needsUpdate = true;
  return tex;
}

function getResistorBands(comp) {
  const raw = `${comp.id || ''} ${comp.value || ''}`.toLowerCase();
  if (raw.includes('3.9k') || raw.includes('3k9') || comp.id === 'R1') {
    return [RESISTOR_BAND_COLORS[3], RESISTOR_BAND_COLORS[9], RESISTOR_BAND_COLORS[2], '#d4af37'];
  }
  if (raw.includes('10k') || comp.id === 'R2' || comp.id === 'R3') {
    return [RESISTOR_BAND_COLORS[1], RESISTOR_BAND_COLORS[0], RESISTOR_BAND_COLORS[3], '#d4af37'];
  }
  const match = raw.match(/(\d+(?:\.\d+)?)\s*(k|m)?/);
  if (match) {
    let val = parseFloat(match[1]);
    if (match[2] === 'k') val *= 1000;
    if (match[2] === 'm') val *= 1_000_000;
    if (val >= 10) {
      const exp = Math.floor(Math.log10(val)) - 1;
      const sig = Math.round(val / Math.pow(10, exp));
      const d1 = Math.floor(sig / 10) % 10;
      const d2 = sig % 10;
      if (exp >= 0 && exp <= 9) {
        return [
          RESISTOR_BAND_COLORS[d1] || '#78350f',
          RESISTOR_BAND_COLORS[d2] || '#1c1917',
          RESISTOR_BAND_COLORS[exp] || '#ea580c',
          '#d4af37',
        ];
      }
    }
  }
  return ['#78350f', '#1c1917', '#ea580c', '#d4af37'];
}

function isExternalHole(holeId) {
  return typeof holeId === 'string' && holeId.startsWith('ext_');
}

function safeHoleToWorld(holeToWorld, holeId) {
  if (!holeId) return null;
  try {
    const p = holeToWorld(holeId);
    if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y) || !Number.isFinite(p.z)) {
      return null;
    }
    return new THREE.Vector3(p.x, p.y, p.z);
  } catch {
    return null;
  }
}

function setGroupOpacity(group, opacity, transparent = opacity < 0.999) {
  group.traverse((child) => {
    if (!child.isMesh || !child.material || child.userData.isHalo) return;
    const mats = Array.isArray(child.material) ? child.material : [child.material];
    for (const mat of mats) {
      if (mat.userData.baseOpacity === undefined) {
        mat.userData.baseOpacity = mat.opacity;
        mat.userData.baseTransparent = mat.transparent;
      }
      mat.opacity = mat.userData.baseOpacity * opacity;
      mat.transparent = transparent || mat.userData.baseTransparent;
    }
  });
}

function tagPickable(object, partId) {
  object.traverse((child) => {
    if (child.isMesh && !child.userData.isHalo) {
      child.userData.partId = partId;
    }
  });
}

function enableShadows(object, cast = true, receive = true) {
  object.traverse((child) => {
    if (child.isMesh && !child.userData.isHalo) {
      child.castShadow = cast;
      child.receiveShadow = receive;
    }
  });
}

function createBentLeadMesh(points, radius, material) {
  const curve = new THREE.CatmullRomCurve3(points, false, 'catmullrom', 0.15);
  const geom = new THREE.TubeGeometry(curve, Math.max(10, points.length * 6), radius, 8, false);
  const mesh = new THREE.Mesh(geom, material);
  mesh.castShadow = true;
  mesh.receiveShadow = false;
  return mesh;
}

function createPinLug(pos, colorHex, metalMat, attachTo = null) {
  const group = new THREE.Group();
  group.position.copy(pos);

  // Small insulated base collar
  const collar = new THREE.Mesh(
    new THREE.CylinderGeometry(0.09, 0.1, 0.12, 14),
    new THREE.MeshStandardMaterial({ color: colorHex, roughness: 0.38, metalness: 0.1 })
  );
  collar.position.y = 0.06;
  group.add(collar);

  // Metal binding post rising to wire exit height
  const post = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.042, 0.22, 12), metalMat);
  post.position.y = 0.14;
  group.add(post);

  // Optional horizontal brass bridge connecting lug cleanly into the host body
  if (attachTo) {
    const bridge = createBentLeadMesh(
      [
        new THREE.Vector3(0, 0.05, 0),
        new THREE.Vector3(attachTo.x - pos.x, 0.05, attachTo.z - pos.z),
      ],
      0.038,
      metalMat
    );
    group.add(bridge);
  }

  return group;
}

function createSoftShadowFloorTexture() {
  return makeCanvasTexture(512, 512, (ctx, w, h) => {
    const cx = w / 2;
    const cy = h / 2;
    const grad = ctx.createRadialGradient(cx, cy, w * 0.08, cx, cy, w * 0.5);
    grad.addColorStop(0, 'rgba(220, 226, 236, 0.85)');
    grad.addColorStop(0.55, 'rgba(232, 237, 244, 0.48)');
    grad.addColorStop(1, 'rgba(244, 246, 249, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
  });
}

function enumerateBreadboardHoles(BREADBOARD, holeToWorld) {
  const rows = BREADBOARD.rows || 30;
  const cols = BREADBOARD.cols || ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'];
  const holes = [];

  for (let r = 1; r <= rows; r++) {
    for (const c of cols) {
      const id = `${c}${r}`;
      const p = safeHoleToWorld(holeToWorld, id);
      if (p) holes.push({ id, pos: p, kind: 'main', row: r, col: c });
    }
  }

  const railPrefixes = [
    { prefix: 'rail_top_pos_', kind: 'rail', polarity: '+' },
    { prefix: 'rail_top_neg_', kind: 'rail', polarity: '-' },
    { prefix: 'rail_bot_pos_', kind: 'rail', polarity: '+' },
    { prefix: 'rail_bot_neg_', kind: 'rail', polarity: '-' },
  ];

  for (const rail of railPrefixes) {
    for (let i = 1; i <= 30; i++) {
      const id = `${rail.prefix}${i}`;
      const p = safeHoleToWorld(holeToWorld, id);
      if (p) holes.push({ id, pos: p, kind: 'rail', prefix: rail.prefix, index: i });
    }
  }

  return holes;
}

function buildBreadboard(BREADBOARD, holeToWorld) {
  const group = new THREE.Group();
  group.name = 'breadboard';

  const topY = BREADBOARD.topY ?? 0.42;
  const pitch = BREADBOARD.pitch ?? 0.32;
  const rows = BREADBOARD.rows || 30;
  const holes = enumerateBreadboardHoles(BREADBOARD, holeToWorld);

  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const h of holes) {
    if (h.pos.x < minX) minX = h.pos.x;
    if (h.pos.x > maxX) maxX = h.pos.x;
    if (h.pos.z < minZ) minZ = h.pos.z;
    if (h.pos.z > maxZ) maxZ = h.pos.z;
  }

  const boardW = Number.isFinite(minX) ? maxX - minX + pitch * 3.1 : rows * pitch + 1.0;
  const boardD = Number.isFinite(minZ) ? maxZ - minZ + pitch * 3.1 : 6.4;
  const centerX = Number.isFinite(minX) ? (minX + maxX) * 0.5 : 0;
  const centerZ = Number.isFinite(minZ) ? (minZ + maxZ) * 0.5 : 0;

  // Base body with subtle rounded corners via ExtrudeGeometry
  const cornerR = 0.16;
  const hw = boardW / 2;
  const hd = boardD / 2;
  const shape = new THREE.Shape();
  shape.moveTo(-hw + cornerR, -hd);
  shape.lineTo(hw - cornerR, -hd);
  shape.quadraticCurveTo(hw, -hd, hw, -hd + cornerR);
  shape.lineTo(hw, hd - cornerR);
  shape.quadraticCurveTo(hw, hd, hw - cornerR, hd);
  shape.lineTo(-hw + cornerR, hd);
  shape.quadraticCurveTo(-hw, hd, -hw, hd - cornerR);
  shape.lineTo(-hw, -hd + cornerR);
  shape.quadraticCurveTo(-hw, -hd, -hw + cornerR, -hd);

  const bodyHeight = Math.max(0.1, topY - 0.052);
  const extrudeGeom = new THREE.ExtrudeGeometry(shape, {
    depth: bodyHeight,
    bevelEnabled: true,
    bevelThickness: 0.025,
    bevelSize: 0.025,
    bevelSegments: 2,
    curveSegments: 6,
  });
  extrudeGeom.rotateX(Math.PI / 2);

  const bodyMat = new THREE.MeshStandardMaterial({
    color: 0xf6f7f9,
    roughness: 0.62,
    metalness: 0.02,
  });
  const bodyMesh = new THREE.Mesh(extrudeGeom, bodyMat);
  // Offset down by bevelThickness so the top bevel face sits strictly below topPlate (topY + 0.002)
  bodyMesh.position.set(centerX, topY - 0.027, centerZ);
  bodyMesh.castShadow = true;
  bodyMesh.receiveShadow = true;
  group.add(bodyMesh);

  // Subtle dark lower rim trim
  const trimGeom = new THREE.BoxGeometry(boardW - 0.08, 0.04, boardD - 0.08);
  const trimMat = new THREE.MeshStandardMaterial({
    color: 0xe2e6ed,
    roughness: 0.78,
    metalness: 0.0,
  });
  const trim = new THREE.Mesh(trimGeom, trimMat);
  trim.position.set(centerX, 0.02, centerZ);
  trim.receiveShadow = true;
  group.add(trim);

  // Top silkscreen texture drawn in exact world-coordinate space
  const texW = 2048;
  const texH = Math.round(texW * (boardD / boardW));
  const worldToPx = (wx, wz) => ({
    x: ((wx - (centerX - hw)) / boardW) * texW,
    y: ((wz - (centerZ - hd)) / boardD) * texH,
  });

  const topTex = makeCanvasTexture(texW, texH, (ctx, w, h) => {
    ctx.fillStyle = '#f8f9fb';
    ctx.fillRect(0, 0, w, h);

    // Subtle matte border line
    ctx.strokeStyle = '#dde3eb';
    ctx.lineWidth = 6;
    ctx.strokeRect(8, 8, w - 16, h - 16);

    // Determine row & col reference coordinates from actual holes
    const mainA = holes.filter((hObj) => hObj.kind === 'main' && hObj.col === 'a');
    const mainE = holes.filter((hObj) => hObj.kind === 'main' && hObj.col === 'e');
    const mainF = holes.filter((hObj) => hObj.kind === 'main' && hObj.col === 'f');
    const mainJ = holes.filter((hObj) => hObj.kind === 'main' && hObj.col === 'j');

    const getRailBounds = (prefix) => {
      const list = holes.filter((hObj) => hObj.prefix === prefix);
      if (!list.length) return null;
      const xs = list.map((i) => i.pos.x);
      return { minX: Math.min(...xs), maxX: Math.max(...xs), z: list[0].pos.z };
    };

    const topPos = getRailBounds('rail_top_pos_');
    const topNeg = getRailBounds('rail_top_neg_');
    const botPos = getRailBounds('rail_bot_pos_');
    const botNeg = getRailBounds('rail_bot_neg_');

    // Subtle rail separator grooves
    if (mainA.length && (topPos || topNeg)) {
      const railZ = Math.max(topPos?.z ?? -999, topNeg?.z ?? -999);
      const sepY = worldToPx(centerX, (railZ + mainA[0].pos.z) * 0.5).y;
      ctx.strokeStyle = '#dfe5ee';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(28, sepY);
      ctx.lineTo(w - 28, sepY);
      ctx.stroke();
    }
    if (mainJ.length && (botPos || botNeg)) {
      const railZ = Math.min(botPos?.z ?? 999, botNeg?.z ?? 999);
      const sepY = worldToPx(centerX, (railZ + mainJ[0].pos.z) * 0.5).y;
      ctx.strokeStyle = '#dfe5ee';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(28, sepY);
      ctx.lineTo(w - 28, sepY);
      ctx.stroke();
    }

    // Power rail stripes (+ red, - blue)
    const drawRailStripe = (bounds, color, offsetSign, symbol) => {
      if (!bounds) return;
      const p1 = worldToPx(bounds.minX - pitch * 0.35, bounds.z + offsetSign * pitch * 0.62);
      const p2 = worldToPx(bounds.maxX + pitch * 0.35, bounds.z + offsetSign * pitch * 0.62);
      ctx.strokeStyle = color;
      ctx.lineWidth = 10;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(p1.x, p1.y);
      ctx.lineTo(p2.x, p2.y);
      ctx.stroke();

      ctx.fillStyle = color;
      ctx.font = 'bold 34px Inter, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(symbol, p1.x - 32, p1.y);
      ctx.fillText(symbol, p2.x + 32, p2.y);
    };

    const topIsPosOuter = (topPos?.z ?? 0) < (topNeg?.z ?? 0);
    drawRailStripe(topPos, '#dc2626', topIsPosOuter ? -1 : 1, '+');
    drawRailStripe(topNeg, '#2563eb', topIsPosOuter ? 1 : -1, '−');

    const botIsPosOuter = (botPos?.z ?? 0) > (botNeg?.z ?? 0);
    drawRailStripe(botPos, '#dc2626', botIsPosOuter ? 1 : -1, '+');
    drawRailStripe(botNeg, '#2563eb', botIsPosOuter ? -1 : 1, '−');

    // Center IC trench tint
    if (mainE.length && mainF.length) {
      const topGap = worldToPx(centerX, mainE[0].pos.z + pitch * 0.42).y;
      const botGap = worldToPx(centerX, mainF[0].pos.z - pitch * 0.42).y;
      ctx.fillStyle = '#e5e9f0';
      ctx.fillRect(0, topGap, w, botGap - topGap);
      ctx.fillStyle = '#d8dee8';
      ctx.fillRect(0, topGap, w, 6);
    }

    // Row numbers (1, 5, 10, 15, 20, 25, 30 highlighted; subtle others)
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const labelOffset = pitch * 0.72;
    for (const hObj of mainA) {
      const showMajor = hObj.row === 1 || hObj.row % 5 === 0;
      const p = worldToPx(hObj.pos.x, hObj.pos.z - labelOffset);
      ctx.fillStyle = showMajor ? '#475569' : '#94a3b8';
      ctx.font = showMajor
        ? '700 28px Inter, system-ui, sans-serif'
        : '500 20px Inter, system-ui, sans-serif';
      ctx.fillText(String(hObj.row), p.x, p.y);
    }
    for (const hObj of mainJ) {
      const showMajor = hObj.row === 1 || hObj.row % 5 === 0;
      const p = worldToPx(hObj.pos.x, hObj.pos.z + labelOffset);
      ctx.fillStyle = showMajor ? '#475569' : '#94a3b8';
      ctx.font = showMajor
        ? '700 28px Inter, system-ui, sans-serif'
        : '500 20px Inter, system-ui, sans-serif';
      ctx.fillText(String(hObj.row), p.x, p.y);
    }

    // Column letters at row 1 left & row N right
    const cols = BREADBOARD.cols || ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'];
    ctx.fillStyle = '#475569';
    ctx.font = '700 26px Inter, system-ui, sans-serif';
    for (const col of cols) {
      const first = holes.find((hObj) => hObj.kind === 'main' && hObj.col === col && hObj.row === 1);
      const last = holes.find((hObj) => hObj.kind === 'main' && hObj.col === col && hObj.row === rows);
      if (first) {
        const p = worldToPx(first.pos.x - pitch * 0.78, first.pos.z);
        ctx.fillText(col.toUpperCase(), p.x, p.y);
      }
      if (last) {
        const p = worldToPx(last.pos.x + pitch * 0.78, last.pos.z);
        ctx.fillText(col.toUpperCase(), p.x, p.y);
      }
    }

    // Crisp recessed hole borders printed underneath instanced dark sockets
    const holePx = Math.max(10, Math.round((pitch * 0.34 / boardW) * texW));
    for (const hObj of holes) {
      const p = worldToPx(hObj.pos.x, hObj.pos.z);
      ctx.fillStyle = '#94a3b8';
      ctx.fillRect(p.x - holePx * 0.78, p.y - holePx * 0.78, holePx * 1.56, holePx * 1.56);
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(p.x - holePx * 0.52, p.y - holePx * 0.52, holePx * 1.04, holePx * 1.04);
    }
  });

  const topPlate = new THREE.Mesh(
    new THREE.PlaneGeometry(boardW, boardD),
    new THREE.MeshStandardMaterial({
      map: topTex,
      roughness: 0.58,
      metalness: 0.02,
    })
  );
  topPlate.rotation.x = -Math.PI / 2;
  topPlate.position.set(centerX, topY + 0.002, centerZ);
  topPlate.receiveShadow = true;
  group.add(topPlate);

  // Subtle recessed IC trench bar in 3D
  const mainE0 = holes.find((hObj) => hObj.kind === 'main' && hObj.col === 'e');
  const mainF0 = holes.find((hObj) => hObj.kind === 'main' && hObj.col === 'f');
  if (mainE0 && mainF0) {
    const gapD = Math.max(0.18, Math.abs(mainF0.pos.z - mainE0.pos.z) - pitch * 0.58);
    const trench = new THREE.Mesh(
      new THREE.BoxGeometry(boardW - 0.16, 0.012, gapD),
      new THREE.MeshStandardMaterial({ color: 0xdce2ea, roughness: 0.85, metalness: 0.0 })
    );
    trench.position.set(centerX, topY + 0.003, (mainE0.pos.z + mainF0.pos.z) * 0.5);
    trench.receiveShadow = true;
    group.add(trench);
  }

  // Instanced dark recessed pin sockets at every exact holeToWorld() coordinate
  const socketGeom = new THREE.BoxGeometry(pitch * 0.34, 0.018, pitch * 0.34);
  const socketMat = new THREE.MeshStandardMaterial({
    color: 0x0f172a,
    roughness: 0.9,
    metalness: 0.12,
  });
  const instanced = new THREE.InstancedMesh(socketGeom, socketMat, holes.length);
  instanced.receiveShadow = true;
  const dummy = new THREE.Object3D();
  holes.forEach((hObj, idx) => {
    dummy.position.set(hObj.pos.x, topY + 0.001, hObj.pos.z);
    dummy.updateMatrix();
    instanced.setMatrixAt(idx, dummy.matrix);
  });
  instanced.instanceMatrix.needsUpdate = true;
  group.add(instanced);

  return { group, boardW, boardD, centerX, centerZ, topY };
}

function buildResistor(comp, pins, topY, metalMat) {
  const group = new THREE.Group();
  const p0 = pins[0].pos;
  const p1 = pins[1]?.pos || p0.clone().add(new THREE.Vector3(1.2, 0, 0));

  const dir = new THREE.Vector3().subVectors(p1, p0);
  const dist = dir.length();
  const mid = new THREE.Vector3().addVectors(p0, p1).multiplyScalar(0.5);
  const bodyY = topY + 0.24;

  const bands = getResistorBands(comp);
  // CylinderGeometry U wraps around the circumference; V runs along the length.
  // Draw horizontal bands along height (V) so they wrap as circular rings around the body.
  const tex = makeCanvasTexture(64, 256, (ctx, w, h) => {
    ctx.fillStyle = '#dec8a2';
    ctx.fillRect(0, 0, w, h);

    // Subtle longitudinal ceramic highlight variation
    const shade = ctx.createLinearGradient(0, 0, 0, h);
    shade.addColorStop(0, 'rgba(90,65,30,0.14)');
    shade.addColorStop(0.18, 'rgba(255,255,255,0.08)');
    shade.addColorStop(0.82, 'rgba(255,255,255,0.08)');
    shade.addColorStop(1, 'rgba(90,65,30,0.14)');
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, w, h);

    const positions = [0.19, 0.34, 0.49, 0.76];
    const widths = [0.085, 0.085, 0.085, 0.07];
    bands.forEach((col, i) => {
      ctx.fillStyle = col;
      ctx.fillRect(0, h * positions[i], w, h * widths[i]);
    });
  });

  const bodyLen = Math.min(Math.max(dist * 0.58, 0.58), 0.88);
  const bodyMat = new THREE.MeshStandardMaterial({
    map: tex,
    roughness: 0.42,
    metalness: 0.04,
  });

  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.115, 0.115, bodyLen, 20), bodyMat);
  body.rotation.z = Math.PI / 2;

  const endCapMat = new THREE.MeshStandardMaterial({
    color: 0xd5bc92,
    roughness: 0.45,
    metalness: 0.04,
  });
  const capL = new THREE.Mesh(new THREE.SphereGeometry(0.122, 16, 12), endCapMat);
  capL.scale.set(0.65, 1, 1);
  capL.position.x = -bodyLen / 2;
  const capR = capL.clone();
  capR.position.x = bodyLen / 2;

  const bodyGroup = new THREE.Group();
  bodyGroup.position.set(mid.x, bodyY, mid.z);
  bodyGroup.rotation.y = -Math.atan2(dir.z, dir.x);
  bodyGroup.add(body, capL, capR);
  group.add(bodyGroup);

  // Leads going cleanly into the exact pin holes
  const u = dir.clone().normalize();
  const leadA = createBentLeadMesh(
    [
      new THREE.Vector3(p0.x, topY - 0.12, p0.z),
      new THREE.Vector3(p0.x, bodyY - 0.02, p0.z),
      new THREE.Vector3(mid.x - u.x * (bodyLen * 0.5), bodyY, mid.z - u.z * (bodyLen * 0.5)),
    ],
    0.024,
    metalMat
  );
  const leadB = createBentLeadMesh(
    [
      new THREE.Vector3(p1.x, topY - 0.12, p1.z),
      new THREE.Vector3(p1.x, bodyY - 0.02, p1.z),
      new THREE.Vector3(mid.x + u.x * (bodyLen * 0.5), bodyY, mid.z + u.z * (bodyLen * 0.5)),
    ],
    0.024,
    metalMat
  );
  group.add(leadA, leadB);

  return { group };
}

function buildDiode(comp, pins, topY, metalMat) {
  const group = new THREE.Group();
  const p0 = pins[0].pos;
  const p1 = pins[1]?.pos || p0.clone().add(new THREE.Vector3(1.2, 0, 0));

  // Ensure silver cathode band is ALWAYS placed on the cathode pin end
  const name0 = (pins[0].name || '').toLowerCase();
  const name1 = (pins[1]?.name || '').toLowerCase();
  let cathodePos = p0;
  let anodePos = p1;
  if (name1.includes('cath') || name1 === 'k') {
    cathodePos = p1;
    anodePos = p0;
  } else if (name0.includes('cath') || name0 === 'k') {
    cathodePos = p0;
    anodePos = p1;
  }

  const dir = new THREE.Vector3().subVectors(cathodePos, anodePos);
  const dist = dir.length();
  const mid = new THREE.Vector3().addVectors(anodePos, cathodePos).multiplyScalar(0.5);
  const bodyY = topY + 0.25;
  const bodyLen = Math.min(Math.max(dist * 0.58, 0.56), 0.86);

  // Texture mapping along cylinder height (y=0 in canvas is v=1 -> +y local -> cathode end)
  const mappedTex = makeCanvasTexture(64, 256, (ctx, w, h) => {
    ctx.fillStyle = '#1b1f26';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#d8dde3';
    ctx.fillRect(0, h * 0.12, w, h * 0.14);
  });

  const bodyMat = new THREE.MeshStandardMaterial({
    map: mappedTex,
    roughness: 0.34,
    metalness: 0.08,
  });

  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.135, 0.135, bodyLen, 20), bodyMat);
  // Orient cylinder local +Y toward cathodePos
  const quat = new THREE.Quaternion().setFromUnitVectors(
    new THREE.Vector3(0, 1, 0),
    dir.clone().normalize()
  );
  body.quaternion.copy(quat);
  body.position.set(mid.x, bodyY, mid.z);
  group.add(body);

  const u = dir.clone().normalize();
  const leadAnode = createBentLeadMesh(
    [
      new THREE.Vector3(anodePos.x, topY - 0.12, anodePos.z),
      new THREE.Vector3(anodePos.x, bodyY - 0.02, anodePos.z),
      new THREE.Vector3(mid.x - u.x * (bodyLen * 0.5), bodyY, mid.z - u.z * (bodyLen * 0.5)),
    ],
    0.028,
    metalMat
  );
  const leadCathode = createBentLeadMesh(
    [
      new THREE.Vector3(cathodePos.x, topY - 0.12, cathodePos.z),
      new THREE.Vector3(cathodePos.x, bodyY - 0.02, cathodePos.z),
      new THREE.Vector3(mid.x + u.x * (bodyLen * 0.5), bodyY, mid.z + u.z * (bodyLen * 0.5)),
    ],
    0.028,
    metalMat
  );
  group.add(leadAnode, leadCathode);

  return { group };
}

function buildPotentiometer(comp, pins, topY, metalMat) {
  const group = new THREE.Group();
  const xs = pins.map((p) => p.pos.x);
  const zs = pins.map((p) => p.pos.z);
  const cx = xs.reduce((a, b) => a + b, 0) / xs.length;
  const cz = zs.reduce((a, b) => a + b, 0) / zs.length;

  const baseGroup = new THREE.Group();
  baseGroup.position.set(cx, topY, cz);

  // Blue trimmer housing
  const baseMat = new THREE.MeshStandardMaterial({
    color: 0x1d4ed8,
    roughness: 0.44,
    metalness: 0.06,
  });
  const baseBox = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.52, 0.85), baseMat);
  baseBox.position.y = 0.28;
  baseGroup.add(baseBox);

  // White top plate with scale ticks
  const dialTex = makeCanvasTexture(256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(0, 0, w, h);

    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 6;
    ctx.strokeRect(8, 8, w - 16, h - 16);

    const rx = w / 2;
    const ry = h / 2;
    for (let i = 0; i <= 10; i++) {
      const ang = THREE.MathUtils.degToRad(135 + (i / 10) * 270);
      const r1 = 84;
      const r2 = i % 5 === 0 ? 104 : 96;
      ctx.strokeStyle = i === 10 ? '#2563eb' : '#475569';
      ctx.lineWidth = i % 5 === 0 ? 6 : 3;
      ctx.beginPath();
      ctx.moveTo(rx + Math.cos(ang) * r1, ry + Math.sin(ang) * r1);
      ctx.lineTo(rx + Math.cos(ang) * r2, ry + Math.sin(ang) * r2);
      ctx.stroke();
    }

    ctx.fillStyle = '#334155';
    ctx.font = 'bold 26px Inter, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('10k', rx, h - 24);
  });

  const topCap = new THREE.Mesh(
    new THREE.BoxGeometry(0.88, 0.05, 0.78),
    new THREE.MeshStandardMaterial({ map: dialTex, roughness: 0.45, metalness: 0.02 })
  );
  topCap.position.y = 0.55;
  baseGroup.add(topCap);

  // Rotating knob assembly
  const knobPivot = new THREE.Group();
  knobPivot.position.y = 0.57;

  const collar = new THREE.Mesh(
    new THREE.CylinderGeometry(0.28, 0.31, 0.14, 24),
    metalMat
  );
  collar.position.y = 0.07;
  knobPivot.add(collar);

  const knob = new THREE.Mesh(
    new THREE.CylinderGeometry(0.23, 0.25, 0.42, 24),
    new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.38, metalness: 0.05 })
  );
  knob.position.y = 0.31;
  knobPivot.add(knob);

  const indicator = new THREE.Mesh(
    new THREE.BoxGeometry(0.055, 0.045, 0.22),
    new THREE.MeshStandardMaterial({ color: 0x2563eb, roughness: 0.3, metalness: 0.05 })
  );
  indicator.position.set(0, 0.525, -0.09);
  knobPivot.add(indicator);

  // Small blue cap ring
  const capTop = new THREE.Mesh(
    new THREE.CylinderGeometry(0.18, 0.18, 0.025, 20),
    new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.5, metalness: 0.1 })
  );
  capTop.position.y = 0.51;
  knobPivot.add(capTop);

  baseGroup.add(knobPivot);
  group.add(baseGroup);

  // Pins going straight down into exact holes
  for (const pin of pins) {
    const lead = createBentLeadMesh(
      [
        new THREE.Vector3(pin.pos.x, topY - 0.12, pin.pos.z),
        new THREE.Vector3(pin.pos.x, topY + 0.12, pin.pos.z),
        new THREE.Vector3(cx + (pin.pos.x - cx) * 0.65, topY + 0.24, cz + (pin.pos.z - cz) * 0.65),
      ],
      0.028,
      metalMat
    );
    group.add(lead);
  }

  return {
    group,
    setPotValue(val) {
      const clamped = THREE.MathUtils.clamp(val ?? 0.5, 0, 1);
      // Sweeps -135 deg (0%) to +135 deg (100%)
      knobPivot.rotation.y = THREE.MathUtils.degToRad(135 - clamped * 270);
    },
  };
}

function buildPUT(comp, pins, topY, metalMat) {
  const group = new THREE.Group();
  const cx = pins.reduce((s, p) => s + p.pos.x, 0) / pins.length;
  const cz = pins.reduce((s, p) => s + p.pos.z, 0) / pins.length;
  const bodyY = topY + 0.52;

  // Classic TO-92 D-shape profile extruded vertically
  const r = 0.23;
  const shape = new THREE.Shape();
  shape.absarc(0, 0, r, 0, Math.PI, false);
  shape.lineTo(-r, -0.14);
  shape.lineTo(r, -0.14);
  shape.closePath();

  const bodyGeom = new THREE.ExtrudeGeometry(shape, {
    depth: 0.56,
    bevelEnabled: true,
    bevelThickness: 0.02,
    bevelSize: 0.02,
    bevelSegments: 2,
    curveSegments: 16,
  });
  // Rotate -90 deg on X so the flat face (original y = -0.14) faces +Z (toward camera)
  // and the rounded back (original y = +0.23) faces -Z.
  bodyGeom.rotateX(-Math.PI / 2);
  bodyGeom.translate(0, -0.28, 0);

  const blackMat = new THREE.MeshStandardMaterial({
    color: 0x1e242c,
    roughness: 0.42,
    metalness: 0.08,
  });

  const bodyGroup = new THREE.Group();
  bodyGroup.position.set(cx, bodyY, cz);

  const body = new THREE.Mesh(bodyGeom, blackMat);
  bodyGroup.add(body);

  // Crisp flat front label plate facing +Z (flat face sits at z = 0.14 + 0.02 bevel = 0.16)
  const labelTex = makeCanvasTexture(256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#1e242c';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 46px Inter, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('2N6027', w / 2, h * 0.24);
    ctx.fillStyle = '#94a3b8';
    ctx.font = '600 28px Inter, system-ui, sans-serif';
    ctx.fillText('PUT', w / 2, h * 0.44);
    ctx.fillStyle = '#e2e8f0';
    ctx.font = 'bold 34px Inter, system-ui, sans-serif';
    ctx.fillText('A   G   K', w / 2, h * 0.66);
    ctx.fillStyle = '#38bdf8';
    ctx.font = 'bold 30px Inter, system-ui, sans-serif';
    ctx.fillText('C   B   E', w / 2, h * 0.86);
  });

  const face = new THREE.Mesh(
    new THREE.PlaneGeometry(0.44, 0.54),
    new THREE.MeshStandardMaterial({ map: labelTex, roughness: 0.45, metalness: 0.02 })
  );
  face.position.set(0, 0.0, 0.164);
  bodyGroup.add(face);

  // Tiny crisp pin-tag strip mounted on top of the flat face so it stays readable from overhead angles
  const topTex = makeCanvasTexture(256, 96, (ctx, w, h) => {
    ctx.fillStyle = '#1e242c';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 30px Inter, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('A   G   K', w / 2, h * 0.34);
    ctx.fillStyle = '#38bdf8';
    ctx.font = 'bold 28px Inter, system-ui, sans-serif';
    ctx.fillText('C   B   E', w / 2, h * 0.72);
  });
  const topLabel = new THREE.Mesh(
    new THREE.PlaneGeometry(0.46, 0.18),
    new THREE.MeshStandardMaterial({ map: topTex, roughness: 0.45, metalness: 0.02 })
  );
  topLabel.rotation.x = -Math.PI / 2;
  // Top bevel face sits at y = +0.30 (depth 0.56/2 + bevelThickness 0.02)
  topLabel.position.set(0, 0.304, -0.02);
  bodyGroup.add(topLabel);

  group.add(bodyGroup);

  for (const pin of pins) {
    const startX = THREE.MathUtils.lerp(cx, pin.pos.x, 0.42);
    const startZ = THREE.MathUtils.lerp(cz, pin.pos.z, 0.42);
    const lead = createBentLeadMesh(
      [
        new THREE.Vector3(pin.pos.x, topY - 0.12, pin.pos.z),
        new THREE.Vector3(pin.pos.x, topY + 0.12, pin.pos.z),
        new THREE.Vector3(startX, bodyY - 0.25, startZ),
      ],
      0.024,
      metalMat
    );
    group.add(lead);
  }

  return { group };
}

function buildSCR(comp, pins, topY, metalMat) {
  const group = new THREE.Group();
  const cx = pins.reduce((s, p) => s + p.pos.x, 0) / pins.length;
  const cz = pins.reduce((s, p) => s + p.pos.z, 0) / pins.length;
  const bodyBottom = topY + 0.48;

  const bodyGroup = new THREE.Group();
  bodyGroup.position.set(cx, bodyBottom, cz);

  // TO-220 plastic epoxy body
  const epoxyMat = new THREE.MeshStandardMaterial({
    color: 0x1e242c,
    roughness: 0.4,
    metalness: 0.1,
    emissive: 0x10b981,
    emissiveIntensity: 0.0,
  });
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.88, 0.36), epoxyMat);
  body.position.y = 0.44;
  bodyGroup.add(body);

  // Metallic heatsink tab at rear/top
  const tabMat = new THREE.MeshStandardMaterial({
    color: 0xcbd5e1,
    roughness: 0.28,
    metalness: 0.88,
  });
  const tab = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.62, 0.09), tabMat);
  tab.position.set(0, 1.15, -0.135);
  bodyGroup.add(tab);

  const tabHole = new THREE.Mesh(
    new THREE.CylinderGeometry(0.14, 0.14, 0.105, 18),
    new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.65, metalness: 0.4 })
  );
  tabHole.rotation.x = Math.PI / 2;
  tabHole.position.set(0, 1.24, -0.135);
  bodyGroup.add(tabHole);

  // Crisp front canvas label
  const labelTex = makeCanvasTexture(256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#1e242c';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 54px Inter, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('SCR', w / 2, h * 0.34);
    ctx.fillStyle = '#94a3b8';
    ctx.font = '600 30px Inter, system-ui, sans-serif';
    ctx.fillText(comp.partNumber || 'BT151', w / 2, h * 0.58);
    ctx.fillStyle = '#cbd5e1';
    ctx.font = '700 28px Inter, system-ui, sans-serif';
    ctx.fillText('K    A    G', w / 2, h * 0.84);
  });

  const front = new THREE.Mesh(
    new THREE.PlaneGeometry(0.84, 0.8),
    new THREE.MeshStandardMaterial({ map: labelTex, roughness: 0.46, metalness: 0.02 })
  );
  front.position.set(0, 0.44, 0.184);
  bodyGroup.add(front);

  // Subtle glowing status bar at top edge when conducting
  const glowMat = new THREE.MeshBasicMaterial({
    color: 0x10b981,
    transparent: true,
    opacity: 0.0,
  });
  const glowStrip = new THREE.Mesh(new THREE.BoxGeometry(0.86, 0.06, 0.38), glowMat);
  glowStrip.position.set(0, 0.88, 0);
  glowStrip.userData.isHalo = true;
  bodyGroup.add(glowStrip);

  group.add(bodyGroup);

  for (const pin of pins) {
    const lead = createBentLeadMesh(
      [
        new THREE.Vector3(pin.pos.x, topY - 0.12, pin.pos.z),
        new THREE.Vector3(pin.pos.x, bodyBottom + 0.04, pin.pos.z),
      ],
      0.032,
      metalMat
    );
    group.add(lead);
  }

  return {
    group,
    setConducting(active, time) {
      if (active) {
        const pulse = 0.55 + 0.45 * Math.sin(time * 16);
        epoxyMat.emissiveIntensity = 0.14 + pulse * 0.14;
        glowMat.opacity = 0.4 + pulse * 0.45;
      } else {
        epoxyMat.emissiveIntensity = 0;
        glowMat.opacity = 0;
      }
    },
  };
}

function buildMotor(comp, pins, metalMat) {
  const group = new THREE.Group();
  const cx = pins.reduce((s, p) => s + p.pos.x, 0) / pins.length;
  const cz = pins.reduce((s, p) => s + p.pos.z, 0) / pins.length;

  // Place motor body neatly to the right of its terminal lugs facing the breadboard
  const bodyCenter = new THREE.Vector3(cx + 1.12, 0.92, cz);

  const motorBodyGroup = new THREE.Group();
  motorBodyGroup.position.copy(bodyCenter);
  // Orient motor shaft slightly toward +Z/+X so the spinning blade is super visible from default camera
  motorBodyGroup.rotation.y = 0;

  // Cradle mount resting solidly on y = 0
  const cradleMat = new THREE.MeshStandardMaterial({
    color: 0x334155,
    roughness: 0.6,
    metalness: 0.25,
  });
  const basePlate = new THREE.Mesh(new THREE.BoxGeometry(1.72, 0.14, 1.55), cradleMat);
  basePlate.position.set(0, -0.85, 0);
  motorBodyGroup.add(basePlate);

  const strut = new THREE.Mesh(new THREE.BoxGeometry(1.38, 0.72, 0.34), cradleMat);
  strut.position.set(0, -0.42, 0);
  motorBodyGroup.add(strut);

  // Main cylindrical metallic motor casing
  const canMat = new THREE.MeshStandardMaterial({
    color: 0xcbd5e1,
    roughness: 0.28,
    metalness: 0.85,
  });
  const can = new THREE.Mesh(new THREE.CylinderGeometry(0.76, 0.76, 1.65, 32), canMat);
  can.rotation.x = Math.PI / 2;
  motorBodyGroup.add(can);

  // Dark blue/slate rear endcap
  const capMat = new THREE.MeshStandardMaterial({
    color: 0x1e3a8a,
    roughness: 0.45,
    metalness: 0.15,
  });
  const rearCap = new THREE.Mesh(new THREE.CylinderGeometry(0.74, 0.74, 0.28, 32), capMat);
  rearCap.rotation.x = Math.PI / 2;
  rearCap.position.z = -0.92;
  motorBodyGroup.add(rearCap);

  // Front mounting collar
  const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.36, 0.18, 24), canMat);
  collar.rotation.x = Math.PI / 2;
  collar.position.z = 0.9;
  motorBodyGroup.add(collar);

  // Tiny nameplate on top
  const labelTex = makeCanvasTexture(256, 96, (ctx, w, h) => {
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#64748b';
    ctx.lineWidth = 4;
    ctx.strokeRect(4, 4, w - 8, h - 8);
    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 34px Inter, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('DC MOTOR', w / 2, h * 0.42);
    ctx.fillStyle = '#93c5fd';
    ctx.font = '600 22px Inter, system-ui, sans-serif';
    ctx.fillText('12V · M1', w / 2, h * 0.74);
  });
  const plate = new THREE.Mesh(
    new THREE.PlaneGeometry(0.95, 0.36),
    new THREE.MeshStandardMaterial({ map: labelTex, roughness: 0.4, metalness: 0.2 })
  );
  plate.position.set(0, 0.77, 0);
  plate.rotation.x = -Math.PI / 2;
  motorBodyGroup.add(plate);

  // Rotating shaft & high-contrast red/white pointer disc + blade
  const rotorPivot = new THREE.Group();
  rotorPivot.position.set(0, 0, 0.98);

  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.085, 0.56, 16), metalMat);
  shaft.rotation.x = Math.PI / 2;
  shaft.position.z = 0.22;
  rotorPivot.add(shaft);

  const discTex = makeCanvasTexture(256, 256, (ctx, w, h) => {
    const rx = w / 2;
    const ry = h / 2;
    ctx.fillStyle = '#f8fafc';
    ctx.beginPath();
    ctx.arc(rx, ry, rx - 4, 0, Math.PI * 2);
    ctx.fill();

    // Bold red quadrant so rotation is unmistakably readable even slowly
    ctx.fillStyle = '#dc2626';
    ctx.beginPath();
    ctx.moveTo(rx, ry);
    ctx.arc(rx, ry, rx - 6, -Math.PI * 0.22, Math.PI * 0.22);
    ctx.closePath();
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(rx, ry);
    ctx.arc(rx, ry, rx - 6, Math.PI * 0.78, Math.PI * 1.22);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.arc(rx, ry, rx - 6, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = '#1e293b';
    ctx.beginPath();
    ctx.arc(rx, ry, 20, 0, Math.PI * 2);
    ctx.fill();
  });

  const disc = new THREE.Mesh(
    new THREE.CylinderGeometry(0.56, 0.56, 0.08, 32),
    [
      new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.45 }),
      new THREE.MeshStandardMaterial({ map: discTex, roughness: 0.35 }),
      new THREE.MeshStandardMaterial({ map: discTex, roughness: 0.35 }),
    ]
  );
  disc.rotation.x = Math.PI / 2;
  disc.position.z = 0.48;
  rotorPivot.add(disc);

  // Mini red pointer fin so side angles also clearly show motion
  const fin = new THREE.Mesh(
    new THREE.BoxGeometry(0.96, 0.08, 0.08),
    new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.35 })
  );
  fin.position.z = 0.54;
  rotorPivot.add(fin);

  motorBodyGroup.add(rotorPivot);
  group.add(motorBodyGroup);

  // Terminal lugs directly at exact ext_motor_pos / ext_motor_neg coordinates, bridged to body
  for (const pin of pins) {
    const isPos = (pin.name || '').includes('+') || (pin.hole || '').includes('pos');
    const anchor = new THREE.Vector3(bodyCenter.x - 0.72, pin.pos.y, pin.pos.z);
    group.add(createPinLug(pin.pos, isPos ? 0xdc2626 : 0x1e293b, metalMat, anchor));
  }

  return {
    group,
    setMotorAngle(angleRad) {
      rotorPivot.rotation.z = angleRad ?? 0;
    },
  };
}

function buildBattery(comp, pins, metalMat) {
  const group = new THREE.Group();
  const cx = pins.reduce((s, p) => s + p.pos.x, 0) / pins.length;
  const cz = pins.reduce((s, p) => s + p.pos.z, 0) / pins.length;

  // Shift battery slightly forward (+Z) so its terminals sit cleanly on the side facing the breadboard
  const batGroup = new THREE.Group();
  batGroup.position.set(cx, 0, cz + 0.68);

  const sideTex = makeCanvasTexture(256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, w, h);

    // Classic metallic gold bottom band
    ctx.fillStyle = '#d97706';
    ctx.fillRect(0, h * 0.64, w, h * 0.36);

    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 88px Inter, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('9V', w / 2, h * 0.34);

    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 28px Inter, system-ui, sans-serif';
    ctx.fillText('BAT1 · DC', w / 2, h * 0.82);
  });

  const matSide = new THREE.MeshStandardMaterial({ map: sideTex, roughness: 0.36, metalness: 0.25 });
  const matTop = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.45, metalness: 0.2 });
  const body = new THREE.Mesh(
    new THREE.BoxGeometry(1.18, 1.85, 0.78),
    [matSide, matSide, matTop, matTop, matSide, matSide]
  );
  body.position.y = 0.925;
  batGroup.add(body);

  // Snap terminals on top (aligned to pin x side: + on right / +x, - on left / -x)
  const termPos = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.18, 6), metalMat);
  termPos.position.set(0.28, 1.94, 0);
  batGroup.add(termPos);

  const termNeg = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, 0.18, 18), metalMat);
  termNeg.position.set(-0.28, 1.94, 0);
  batGroup.add(termNeg);

  // Subtle +/- marks
  const plusMark = new THREE.Mesh(
    new THREE.BoxGeometry(0.22, 0.02, 0.055),
    new THREE.MeshBasicMaterial({ color: 0xef4444 })
  );
  plusMark.position.set(0.28, 1.862, 0.24);
  batGroup.add(plusMark);
  const plusMarkV = plusMark.clone();
  plusMarkV.rotation.y = Math.PI / 2;
  batGroup.add(plusMarkV);

  const minusMark = new THREE.Mesh(
    new THREE.BoxGeometry(0.22, 0.02, 0.055),
    new THREE.MeshBasicMaterial({ color: 0x94a3b8 })
  );
  minusMark.position.set(-0.28, 1.862, 0.24);
  batGroup.add(minusMark);

  group.add(batGroup);

  for (const pin of pins) {
    const isPos = (pin.name || '').includes('+') || (pin.hole || '').includes('pos');
    const anchor = new THREE.Vector3(pin.pos.x, pin.pos.y, batGroup.position.z - 0.34);
    group.add(createPinLug(pin.pos, isPos ? 0xdc2626 : 0x1e293b, metalMat, anchor));
  }

  return { group };
}

function buildTransformer(comp, pins, metalMat) {
  const group = new THREE.Group();
  const cx = pins.reduce((s, p) => s + p.pos.x, 0) / pins.length;
  const cz = pins.reduce((s, p) => s + p.pos.z, 0) / pins.length;

  // Place transformer body neatly to the left of its terminal lugs facing the breadboard
  const trGroup = new THREE.Group();
  trGroup.position.set(cx - 1.12, 0, cz);

  // Laminated iron core frame
  const coreMat = new THREE.MeshStandardMaterial({
    color: 0x475569,
    roughness: 0.45,
    metalness: 0.72,
  });
  const baseFoot = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.14, 1.5), coreMat);
  baseFoot.position.y = 0.07;
  trGroup.add(baseFoot);

  const core = new THREE.Mesh(new THREE.BoxGeometry(1.72, 1.48, 1.18), coreMat);
  core.position.y = 0.86;
  trGroup.add(core);

  // Copper winding bands protruding from sides
  const copperMat = new THREE.MeshStandardMaterial({
    color: 0xb45309,
    roughness: 0.34,
    metalness: 0.76,
  });
  const bobbinL = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.96, 1.28), copperMat);
  bobbinL.position.set(-0.34, 0.88, 0);
  trGroup.add(bobbinL);

  const bobbinR = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.96, 1.28), copperMat);
  bobbinR.position.set(0.34, 0.88, 0);
  trGroup.add(bobbinR);

  // Top label plate
  const labelTex = makeCanvasTexture(256, 128, (ctx, w, h) => {
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#64748b';
    ctx.lineWidth = 4;
    ctx.strokeRect(4, 4, w - 8, h - 8);
    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 34px Inter, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('TR1', w / 2, h * 0.34);
    ctx.fillStyle = '#fbbf24';
    ctx.font = '700 28px Inter, system-ui, sans-serif';
    ctx.fillText('12V AC / CT', w / 2, h * 0.68);
  });
  const topLabel = new THREE.Mesh(
    new THREE.PlaneGeometry(1.4, 0.7),
    new THREE.MeshStandardMaterial({ map: labelTex, roughness: 0.42, metalness: 0.15 })
  );
  topLabel.rotation.x = -Math.PI / 2;
  topLabel.position.set(0, 1.605, 0);
  trGroup.add(topLabel);

  group.add(trGroup);

  for (const pin of pins) {
    const isCt = (pin.hole || '').includes('ct') || (pin.net || '') === 'GND';
    const anchor = new THREE.Vector3(trGroup.position.x + 0.82, pin.pos.y, pin.pos.z);
    group.add(createPinLug(pin.pos, isCt ? 0x1e293b : 0xf59e0b, metalMat, anchor));
  }

  return { group };
}

function buildFallbackComponent(comp, pins, topY, metalMat) {
  const group = new THREE.Group();
  const cx = pins.reduce((s, p) => s + p.pos.x, 0) / pins.length;
  const cz = pins.reduce((s, p) => s + p.pos.z, 0) / pins.length;

  const box = new THREE.Mesh(
    new THREE.BoxGeometry(0.65, 0.42, 0.45),
    new THREE.MeshStandardMaterial({ color: comp.color || 0x475569, roughness: 0.45, metalness: 0.1 })
  );
  box.position.set(cx, topY + 0.28, cz);
  group.add(box);

  for (const pin of pins) {
    group.add(createBentLeadMesh([new THREE.Vector3(pin.pos.x, topY - 0.1, pin.pos.z), new THREE.Vector3(pin.pos.x, topY + 0.22, pin.pos.z)], 0.025, metalMat));
  }
  return { group };
}

function buildJumperWire(wire, pFrom, pTo, topY) {
  const group = new THREE.Group();
  const fromExternal = isExternalHole(wire.from);
  const toExternal = isExternalHole(wire.to);

  const yStart = fromExternal ? pFrom.y + 0.2 : topY - 0.04;
  const yEnd = toExternal ? pTo.y + 0.2 : topY - 0.04;

  const dist = pFrom.distanceTo(pTo);
  const arcH = wire.arcHeight ?? Math.min(1.85, Math.max(0.55, 0.4 + dist * 0.16));
  const peakY = Math.max(yStart, yEnd, topY) + arcH;

  const liftStart = Math.min(peakY - 0.1, Math.max(yStart + 0.35, topY + 0.42));
  const liftEnd = Math.min(peakY - 0.1, Math.max(yEnd + 0.35, topY + 0.42));

  const mid1 = new THREE.Vector3(
    THREE.MathUtils.lerp(pFrom.x, pTo.x, 0.28),
    peakY,
    THREE.MathUtils.lerp(pFrom.z, pTo.z, 0.28)
  );
  const mid2 = new THREE.Vector3(
    THREE.MathUtils.lerp(pFrom.x, pTo.x, 0.72),
    peakY,
    THREE.MathUtils.lerp(pFrom.z, pTo.z, 0.72)
  );

  const curve = new THREE.CatmullRomCurve3(
    [
      new THREE.Vector3(pFrom.x, yStart, pFrom.z),
      new THREE.Vector3(pFrom.x, liftStart, pFrom.z),
      mid1,
      mid2,
      new THREE.Vector3(pTo.x, liftEnd, pTo.z),
      new THREE.Vector3(pTo.x, yEnd, pTo.z),
    ],
    false,
    'catmullrom',
    0.45
  );

  const geom = new THREE.TubeGeometry(curve, Math.max(24, Math.round(dist * 10)), 0.036, 10, false);
  const mat = new THREE.MeshStandardMaterial({
    color: wire.color || 0x2563eb,
    roughness: 0.36,
    metalness: 0.04,
  });
  const tube = new THREE.Mesh(geom, mat);
  tube.castShadow = true;
  tube.receiveShadow = false;
  group.add(tube);

  // Neat dark heat-shrink boot collars where wires plug into breadboard holes
  const bootGeom = new THREE.CylinderGeometry(0.056, 0.05, 0.13, 12);
  const bootMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.55, metalness: 0.1 });
  if (!fromExternal) {
    const bootA = new THREE.Mesh(bootGeom, bootMat);
    bootA.position.set(pFrom.x, topY + 0.06, pFrom.z);
    group.add(bootA);
  }
  if (!toExternal) {
    const bootB = new THREE.Mesh(bootGeom, bootMat);
    bootB.position.set(pTo.x, topY + 0.06, pTo.z);
    group.add(bootB);
  }

  return { group, curve, wire };
}

function createHaloRing(pos, topY, isExternal, colorHex) {
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(isExternal ? 0.13 : 0.10, isExternal ? 0.21 : 0.17, 24),
    new THREE.MeshBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
      depthWrite: false,
    })
  );
  ring.rotation.x = -Math.PI / 2;
  ring.position.set(pos.x, isExternal ? pos.y + 0.05 : topY + 0.018, pos.z);
  ring.userData.isHalo = true;
  return ring;
}

export function createBreadboardScene(container, circuitData, callbacks = {}) {
  const { BREADBOARD = {}, COMPONENTS = [], WIRES = [], holeToWorld } = circuitData || {};

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(COLOR_BG);
  scene.fog = new THREE.Fog(COLOR_BG, 28, 66);

  const width = Math.max(container.clientWidth || window.innerWidth, 1);
  const height = Math.max(container.clientHeight || window.innerHeight, 1);

  const camera = new THREE.PerspectiveCamera(36, width / height, 0.1, 100);

  const renderer = new THREE.WebGLRenderer({
    antialias: true,
    powerPreference: 'high-performance',
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(width, height);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.04;
  container.appendChild(renderer.domElement);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.maxPolarAngle = Math.PI * 0.475;
  controls.minPolarAngle = 0.18;
  controls.minDistance = 4.5;
  controls.maxDistance = 34;
  controls.touches = {
    ONE: THREE.TOUCH.ROTATE,
    TWO: THREE.TOUCH.DOLLY_PAN,
  };

  // Studio white-mode lighting
  const hemiLight = new THREE.HemisphereLight(0xffffff, 0xd8e1ee, 1.15);
  hemiLight.position.set(0, 18, 0);
  scene.add(hemiLight);

  const keyLight = new THREE.DirectionalLight(0xffffff, 1.2);
  keyLight.position.set(8, 15, 10);
  keyLight.castShadow = true;
  keyLight.shadow.mapSize.width = 2048;
  keyLight.shadow.mapSize.height = 2048;
  keyLight.shadow.camera.near = 2;
  keyLight.shadow.camera.far = 42;
  const sBound = 12;
  keyLight.shadow.camera.left = -sBound;
  keyLight.shadow.camera.right = sBound;
  keyLight.shadow.camera.top = sBound;
  keyLight.shadow.camera.bottom = -sBound;
  keyLight.shadow.bias = -0.0005;
  keyLight.shadow.normalBias = 0.02;
  scene.add(keyLight);

  const fillLight = new THREE.DirectionalLight(0xe0ecff, 0.5);
  fillLight.position.set(-9, 9, -8);
  scene.add(fillLight);

  // Soft studio tabletop ground
  const floorTex = createSoftShadowFloorTexture();
  const floorMat = new THREE.MeshBasicMaterial({
    map: floorTex,
    transparent: true,
    depthWrite: false,
  });
  const softDisc = new THREE.Mesh(new THREE.PlaneGeometry(34, 34), floorMat);
  softDisc.rotation.x = -Math.PI / 2;
  softDisc.position.y = -0.005;
  scene.add(softDisc);

  const shadowCatcher = new THREE.Mesh(
    new THREE.PlaneGeometry(50, 50),
    new THREE.ShadowMaterial({ opacity: 0.14 })
  );
  shadowCatcher.rotation.x = -Math.PI / 2;
  shadowCatcher.position.y = 0;
  shadowCatcher.receiveShadow = true;
  scene.add(shadowCatcher);

  const metalMat = new THREE.MeshStandardMaterial({
    color: 0xd1d5db,
    roughness: 0.22,
    metalness: 0.9,
  });

  // Build breadboard
  const bb = buildBreadboard(BREADBOARD, holeToWorld);
  const topY = bb.topY;
  scene.add(bb.group);

  // Build components
  const contentRoot = new THREE.Group();
  scene.add(contentRoot);

  const componentEntries = [];
  const pickableRoots = [];
  let potController = null;
  let motorController = null;
  let scrController = null;

  for (const comp of COMPONENTS) {
    const resolvedPins = (comp.pins || [])
      .map((pin) => ({ ...pin, pos: safeHoleToWorld(holeToWorld, pin.hole) }))
      .filter((pin) => pin.pos !== null);

    if (resolvedPins.length === 0) continue;

    let built;
    const type = (comp.type || '').toLowerCase();
    if (type === 'resistor') {
      built = buildResistor(comp, resolvedPins, topY, metalMat);
    } else if (type === 'diode') {
      built = buildDiode(comp, resolvedPins, topY, metalMat);
    } else if (type === 'potentiometer' || type === 'pot') {
      built = buildPotentiometer(comp, resolvedPins, topY, metalMat);
      potController = built;
    } else if (type === 'put') {
      built = buildPUT(comp, resolvedPins, topY, metalMat);
    } else if (type === 'scr') {
      built = buildSCR(comp, resolvedPins, topY, metalMat);
      scrController = built;
    } else if (type === 'motor') {
      built = buildMotor(comp, resolvedPins, metalMat);
      motorController = built;
    } else if (type === 'battery') {
      built = buildBattery(comp, resolvedPins, metalMat);
    } else if (type === 'transformer') {
      built = buildTransformer(comp, resolvedPins, metalMat);
    } else {
      built = buildFallbackComponent(comp, resolvedPins, topY, metalMat);
    }

    enableShadows(built.group, true, true);
    tagPickable(built.group, comp.id);
    contentRoot.add(built.group);
    pickableRoots.push(built.group);

    // Pre-create active step halo rings at component pin positions
    const activeRings = resolvedPins.map((pin) => {
      const ring = createHaloRing(pin.pos, topY, isExternalHole(pin.hole), COLOR_RING_ACTIVE);
      ring.visible = false;
      scene.add(ring);
      return ring;
    });

    // Selection bounding ring
    const box = new THREE.Box3().setFromObject(built.group);
    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    box.getSize(size);
    box.getCenter(center);
    const selHelper = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(size.x + 0.16, size.y + 0.12, size.z + 0.16)),
      new THREE.LineBasicMaterial({ color: COLOR_RING_SELECT, transparent: true, opacity: 0.9 })
    );
    selHelper.position.copy(center);
    selHelper.visible = false;
    selHelper.userData.isHalo = true;
    scene.add(selHelper);

    componentEntries.push({
      id: comp.id,
      step: comp.step ?? 1,
      group: built.group,
      activeRings,
      selHelper,
    });
  }

  // Build jumper wires & flow beads
  const wireEntries = [];
  const flowBeads = [];
  const beadGeom = new THREE.SphereGeometry(0.056, 10, 10);

  for (const wire of WIRES) {
    const pFrom = safeHoleToWorld(holeToWorld, wire.from);
    const pTo = safeHoleToWorld(holeToWorld, wire.to);
    if (!pFrom || !pTo) continue;

    const built = buildJumperWire(wire, pFrom, pTo, topY);
    contentRoot.add(built.group);

    const activeRings = [
      createHaloRing(pFrom, topY, isExternalHole(wire.from), COLOR_RING_ACTIVE),
      createHaloRing(pTo, topY, isExternalHole(wire.to), COLOR_RING_ACTIVE),
    ];
    activeRings.forEach((r) => {
      r.visible = false;
      scene.add(r);
    });

    const entry = {
      id: wire.id,
      step: wire.step ?? 1,
      net: wire.net,
      group: built.group,
      curve: built.curve,
      activeRings,
    };
    wireEntries.push(entry);

    if (!EXCLUDED_FLOW_NETS.has(wire.net)) {
      const beadColor = ENERGIZED_NET_COLORS[wire.net] ?? COLOR_ACCENT;
      const beadMat = new THREE.MeshBasicMaterial({
        color: beadColor,
        transparent: true,
        opacity: 0.92,
      });
      const count = 2;
      for (let i = 0; i < count; i++) {
        const mesh = new THREE.Mesh(beadGeom, beadMat);
        mesh.visible = false;
        mesh.userData.isHalo = true;
        scene.add(mesh);
        flowBeads.push({
          mesh,
          entry,
          offset: i / count,
          speed: 0.36 + (i % 2) * 0.04,
        });
      }
    }
  }

  // Compute responsive isometric camera framing covering breadboard + all off-board parts
  const worldBounds = new THREE.Box3();
  worldBounds.expandByObject(bb.group);
  worldBounds.expandByObject(contentRoot);
  const boundsCenter = new THREE.Vector3();
  const boundsSize = new THREE.Vector3();
  worldBounds.getCenter(boundsCenter);
  worldBounds.getSize(boundsSize);

  function computeCameraPose() {
    const aspect = Math.max(camera.aspect, 0.35);
    const fovRad = THREE.MathUtils.degToRad(camera.fov);
    const horizFactor = aspect < 1 ? 1.18 : 0.96;
    const distY = (boundsSize.y * 0.65) / Math.tan(fovRad / 2);
    const distX = ((boundsSize.x * 0.62) / Math.tan(fovRad / 2)) / aspect;
    const distZ = (boundsSize.z * 0.72) / Math.tan(fovRad / 2);
    const dist = Math.max(distX, distY, distZ, 9.5) * horizFactor;

    const dir = new THREE.Vector3(0.32, 0.74, 0.92).normalize();
    const target = boundsCenter.clone().add(new THREE.Vector3(0, -0.1, 0.25));
    const position = target.clone().addScaledVector(dir, dist);
    return { target, position };
  }

  function resetCamera() {
    const { target, position } = computeCameraPose();
    camera.position.copy(position);
    controls.target.copy(target);
    controls.update();
  }
  resetCamera();

  // State synchronized via update()
  const state = {
    powerOn: true,
    potValue: 0.65,
    currentStep: 1,
    showAll: true,
    motorAngleRad: 0,
    scrConducting: false,
    activeFlow: true,
    selectedId: null,
  };

  function applyVisibility() {
    const { showAll, currentStep, selectedId } = state;

    for (const c of componentEntries) {
      if (showAll) {
        c.group.visible = true;
        setGroupOpacity(c.group, 1);
        c.activeRings.forEach((r) => (r.visible = false));
      } else {
        const isDone = c.step < currentStep;
        const isCurrent = c.step === currentStep;
        c.group.visible = isDone || isCurrent;
        if (isDone) setGroupOpacity(c.group, 1);
        if (isCurrent) setGroupOpacity(c.group, 1);
        c.activeRings.forEach((r) => (r.visible = isCurrent));
      }
      c.selHelper.visible = c.group.visible && c.id === selectedId;
    }

    for (const w of wireEntries) {
      if (showAll) {
        w.group.visible = true;
        setGroupOpacity(w.group, 1);
        w.activeRings.forEach((r) => (r.visible = false));
      } else {
        const isDone = w.step < currentStep;
        const isCurrent = w.step === currentStep;
        w.group.visible = isDone || isCurrent;
        if (isDone) setGroupOpacity(w.group, 1);
        if (isCurrent) setGroupOpacity(w.group, 1);
        w.activeRings.forEach((r) => (r.visible = isCurrent));
      }
    }
  }

  function update(next = {}) {
    Object.assign(state, next);
    if (potController) potController.setPotValue(state.potValue);
    if (motorController) motorController.setMotorAngle(state.motorAngleRad);
    applyVisibility();
  }

  function setWireMode(mode) {
    state.showAll = mode === 'all';
    applyVisibility();
  }

  // Raycasting click/tap (ignore orbit drags)
  const raycaster = new THREE.Raycaster();
  const pointerNdc = new THREE.Vector2();
  let downPos = null;

  function pickAtClient(clientX, clientY) {
    const rect = renderer.domElement.getBoundingClientRect();
    pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointerNdc, camera);
    const visibleRoots = pickableRoots.filter((r) => r.visible);
    const hits = raycaster.intersectObjects(visibleRoots, true);
    for (const hit of hits) {
      if (hit.object?.userData?.partId) return hit.object.userData.partId;
    }
    return null;
  }

  const onPointerDown = (e) => {
    downPos = { x: e.clientX, y: e.clientY };
  };

  const onPointerUp = (e) => {
    if (!downPos) return;
    const dx = e.clientX - downPos.x;
    const dy = e.clientY - downPos.y;
    downPos = null;
    if (Math.hypot(dx, dy) > 6) return;
    const picked = pickAtClient(e.clientX, e.clientY);
    if (typeof callbacks.onSelectPart === 'function') {
      callbacks.onSelectPart(picked);
    }
  };

  const onPointerMove = (e) => {
    if (e.pointerType !== 'mouse') return;
    const hovered = pickAtClient(e.clientX, e.clientY);
    renderer.domElement.style.cursor = hovered ? 'pointer' : 'grab';
  };

  renderer.domElement.addEventListener('pointerdown', onPointerDown);
  renderer.domElement.addEventListener('pointerup', onPointerUp);
  renderer.domElement.addEventListener('pointermove', onPointerMove);

  // ResizeObserver for clean fluid responsiveness
  const resizeObserver = new ResizeObserver((entries) => {
    for (const entry of entries) {
      const w = Math.max(Math.round(entry.contentRect.width), 1);
      const h = Math.max(Math.round(entry.contentRect.height), 1);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    }
  });
  resizeObserver.observe(container);

  // Animation loop
  let rafId = 0;
  let disposed = false;
  const clock = new THREE.Clock();
  const tempPos = new THREE.Vector3();

  function animate() {
    if (disposed) return;
    rafId = requestAnimationFrame(animate);

    const t = clock.getElapsedTime();
    controls.update();

    // Gentle pulse on active step halo rings
    const pulse = 0.65 + 0.35 * Math.sin(t * 4.2);
    const scalePulse = 0.94 + 0.14 * Math.sin(t * 4.2);
    if (!state.showAll) {
      for (const c of componentEntries) {
        if (c.step === state.currentStep) {
          for (const r of c.activeRings) {
            r.material.opacity = pulse * 0.9;
            r.scale.setScalar(scalePulse);
          }
        }
      }
      for (const w of wireEntries) {
        if (w.step === state.currentStep) {
          for (const r of w.activeRings) {
            r.material.opacity = pulse * 0.9;
            r.scale.setScalar(scalePulse);
          }
        }
      }
    }

    // Subtle SCR conducting indicator glow
    if (scrController) {
      scrController.setConducting(Boolean(state.powerOn && state.scrConducting), t);
    }

    // Subtle animated current-flow beads on energized visible wires
    const showFlow = Boolean(state.powerOn && state.activeFlow);
    for (const b of flowBeads) {
      if (showFlow && b.entry.group.visible) {
        const u = (t * b.speed + b.offset) % 1;
        b.entry.curve.getPointAt(u, tempPos);
        b.mesh.position.copy(tempPos);
        b.mesh.visible = true;
      } else {
        b.mesh.visible = false;
      }
    }

    renderer.render(scene, camera);
  }

  applyVisibility();
  animate();

  function dispose() {
    disposed = true;
    cancelAnimationFrame(rafId);
    resizeObserver.disconnect();
    renderer.domElement.removeEventListener('pointerdown', onPointerDown);
    renderer.domElement.removeEventListener('pointerup', onPointerUp);
    renderer.domElement.removeEventListener('pointermove', onPointerMove);
    controls.dispose();

    scene.traverse((obj) => {
      if (obj.geometry) obj.geometry.dispose();
      if (obj.material) {
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const mat of mats) {
          if (mat.map) mat.map.dispose();
          mat.dispose();
        }
      }
    });

    renderer.dispose();
    if (renderer.domElement.parentNode === container) {
      container.removeChild(renderer.domElement);
    }
  }

  return {
    update,
    resetCamera,
    setWireMode,
    dispose,
  };
}
