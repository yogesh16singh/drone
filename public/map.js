import {droneFreshness, freshness, FRESHNESS_MS} from './freshness.js';

const palette = {incident:'#f6bd7c', hazard:'#fb977c', staging:'#a9f1bf', search:'#bca5fe', note:'#ffd08d'};

function canvasSize(canvas) {
  const w = canvas.clientWidth, h = canvas.clientHeight;
  const ratio = Math.min(devicePixelRatio || 1, 2);
  if (!w || !h) return null;
  if (canvas.width !== Math.round(w * ratio) || canvas.height !== Math.round(h * ratio)) {
    canvas.width = Math.round(w * ratio);
    canvas.height = Math.round(h * ratio);
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  return {ctx, w, h};
}

function sitePlan(ctx, w, h, thermal = false) {
  ctx.fillStyle = thermal ? '#232132' : '#293b35';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = thermal ? '#423344' : '#3d4b43';
  for (const [x, y, a, b] of [[0, .19, 1, .08], [.12, 0, .07, 1], [.78, 0, .055, 1], [0, .74, 1, .06], [.21, .56, .54, .04]])
    ctx.fillRect(x * w, y * h, a * w, b * h);
  ctx.strokeStyle = thermal ? '#6b4e68' : '#63746a';
  ctx.lineWidth = 1;
  ctx.setLineDash([4, 6]);
  for (const [a, b, c, d] of [[0, .23, 1, .23], [.155, 0, .155, 1], [.807, 0, .807, 1], [0, .77, 1, .77]]) {
    ctx.beginPath(); ctx.moveTo(a * w, b * h); ctx.lineTo(c * w, d * h); ctx.stroke();
  }
  ctx.setLineDash([]);
  ctx.strokeStyle = thermal ? '#2c2c39' : '#344740';
  for (let i = 1; i < 16; i++) {
    ctx.beginPath();
    ctx.moveTo(w * i / 16, 0); ctx.lineTo(w * i / 16, h);
    ctx.moveTo(0, h * i / 16); ctx.lineTo(w, h * i / 16);
    ctx.stroke();
  }
  const roofs = [[.25, .31, .22, .18, 'WAREHOUSE A'], [.53, .31, .19, .20, 'WAREHOUSE B'],
    [.24, .62, .17, .08, 'BUILDING C'], [.48, .63, .13, .07, 'UTILITIES'], [.86, .46, .10, .09, 'EAST GATE']];
  for (const [x, y, a, b, name] of roofs) {
    ctx.fillStyle = thermal ? '#735264' : '#51645a';
    ctx.strokeStyle = thermal ? '#a2737d' : '#74837a';
    ctx.fillRect(x * w, y * h, a * w, b * h);
    ctx.strokeRect(x * w, y * h, a * w, b * h);
    ctx.beginPath();
    ctx.moveTo(x * w, (y + b / 2) * h); ctx.lineTo((x + a) * w, (y + b / 2) * h); ctx.stroke();
    if (w > 480) {
      ctx.fillStyle = '#e0e9de'; ctx.font = '600 10px system-ui'; ctx.textAlign = 'center';
      ctx.fillText(name, (x + a / 2) * w, (y + b / 2) * h - 5);
    }
  }
  for (const x of [.665, .72]) {
    ctx.fillStyle = thermal ? '#80566b' : '#53655c';
    ctx.strokeStyle = '#879a8c';
    ctx.beginPath(); ctx.arc(x * w, .66 * h, Math.min(w, h) * .026, 0, 2 * Math.PI); ctx.fill(); ctx.stroke();
  }
}

export function drawMap(canvas, {snapshot, tab, editor, contextMarker, featureId, live, connected, now}) {
  if (!snapshot || tab !== 'overview') return;
  const size = canvasSize(canvas);
  if (!size) return;
  const {ctx, w, h} = size;
  sitePlan(ctx, w, h);
  const marker = (x, y, label, color, diamond = false) => {
    ctx.beginPath();
    if (diamond) {
      ctx.moveTo(x * w, y * h - 7); ctx.lineTo(x * w + 7, y * h); ctx.lineTo(x * w, y * h + 7);
      ctx.lineTo(x * w - 7, y * h); ctx.closePath();
    } else ctx.arc(x * w, y * h, 6, 0, Math.PI * 2);
    ctx.fillStyle = color; ctx.fill();
    ctx.strokeStyle = '#162622'; ctx.lineWidth = 2; ctx.stroke();
    ctx.font = '600 12px system-ui'; ctx.textAlign = 'left';
    const maxX = w - ctx.measureText(label).width - 5;
    const labelX = Math.max(4, Math.min(x * w + 10, maxX));
    ctx.strokeStyle = '#192621'; ctx.lineWidth = 4; ctx.strokeText(label, labelX, y * h - 9);
    ctx.fillStyle = color; ctx.fillText(label, labelX, y * h - 9);
  };
  const drawFeature = (item, selected = false) => {
    const color = palette[item.style] || palette.note;
    if (!item.points.length) return;
    if (item.shape === 'point') return marker(...item.points[0], item.title, color, true);
    ctx.beginPath();
    item.points.forEach(([x, y], index) => index ? ctx.lineTo(x * w, y * h) : ctx.moveTo(x * w, y * h));
    if (item.shape === 'area' && item.points.length > 2) {
      ctx.closePath(); ctx.fillStyle = color + '40'; ctx.fill();
    }
    ctx.strokeStyle = color; ctx.lineWidth = selected ? 4 : 2; ctx.stroke();
    marker(...item.points[0], item.title, color, true);
  };
  for (const feature of snapshot.features) drawFeature(feature, feature.id === featureId);
  if (contextMarker) drawFeature(contextMarker, true);
  for (const member of snapshot.people) {
    if (!member.position) continue;
    const state = freshness(member.position.at, now, connected && member.status === 'connected', true, FRESHNESS_MS.participant);
    const current = !live || state === 'Live';
    marker(...member.position.point, member.name + (current ? '' : ' · ' + state), current ? '#a0c7ff' : '#aebbb9');
  }
  for (const drone of snapshot.drones) {
    if (drone.x === undefined) continue;
    const fresh = droneFreshness(drone, now, connected);
    const color = fresh === 'Live' || !live ? '#a7edba' : '#b2bfb9';
    if (drone.target) {
      ctx.beginPath(); ctx.moveTo(drone.x * w, drone.y * h); ctx.lineTo(drone.target[0] * w - 12, drone.target[1] * h);
      ctx.lineTo(drone.target[0] * w + 12, drone.target[1] * h); ctx.closePath();
      ctx.fillStyle = color + '40'; ctx.fill();
    }
    marker(drone.x, drone.y, drone.id + (fresh === 'Live' || !live ? '' : ' · ' + fresh), color, true);
  }
  if (editor?.points?.length) drawFeature({title: 'Draft', ...editor}, true);
}

export function drawFeed(canvas, drone) {
  const size = canvasSize(canvas);
  if (!size) return;
  const {ctx, w, h} = size;
  ctx.fillStyle = '#171c1a'; ctx.fillRect(0, 0, w, h);
  if (!drone.frame) {
    ctx.fillStyle = '#c4d4cb'; ctx.font = '14px system-ui'; ctx.fillText('Waiting for an observation', 12, 25);
    return;
  }
  const [x, y] = drone.frame.target;
  ctx.save();
  ctx.translate(w / 2 - x * w * 1.8, h / 2 - y * h * 1.8);
  sitePlan(ctx, w * 1.8, h * 1.8, drone.id === 'UAV-02');
  ctx.restore();
  ctx.strokeStyle = '#f0f6dc';
  ctx.beginPath(); ctx.arc(w / 2, h / 2, 16, 0, 2 * Math.PI); ctx.stroke();
  ctx.fillStyle = '#111e19'; ctx.fillRect(8, 8, 138, 24);
  ctx.fillStyle = '#f1f5df'; ctx.font = '12px system-ui';
  ctx.fillText(drone.id + ' / ' + (drone.id === 'UAV-02' ? 'THERMAL' : 'OPTICAL'), 16, 24);
}
