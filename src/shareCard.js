/**
 * 战报分享卡：离屏 canvas 画成绩图，用图分享（比纯文字链接更吸引点击）。
 * battleReport(summary, done, total) → 结算页战报
 * promo() → 大厅通用宣传卡（带玩家累计战绩）
 */
var CONFIG = require('./config');
var Platform = require('./platform');
var UI = require('./ui');
var T = UI.T;

var W = 500;
var H = 400;

function drawBg(ctx) {
  var g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#FBEDD0');
  g.addColorStop(0.65, '#F2DFBA');
  g.addColorStop(1, '#DDBE8B');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);

  // 瓷砖墙装饰
  ctx.save();
  ctx.globalAlpha = 0.35;
  ctx.strokeStyle = '#E2C99F';
  ctx.lineWidth = 1;
  for (var x = 0; x < W; x += 50) {
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H * 0.62); ctx.stroke();
  }
  for (var y = 0; y < H * 0.62; y += 50) {
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke();
  }
  ctx.restore();
}

function drawPotato(ctx, x, y, r) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(1.12, 0.94);
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fillStyle = '#B0743E';
  ctx.fill();
  ctx.strokeStyle = 'rgba(80,45,18,0.35)';
  ctx.lineWidth = 2;
  ctx.stroke();
  // 削开的果肉
  ctx.beginPath();
  ctx.arc(r * 0.25, r * 0.22, r * 0.5, 0, Math.PI * 2);
  ctx.fillStyle = '#F8E6B4';
  ctx.fill();
  // 眼睛
  ctx.beginPath();
  ctx.arc(-r * 0.34, -r * 0.2, r * 0.09, 0, Math.PI * 2);
  ctx.arc(r * 0.2, -r * 0.22, r * 0.09, 0, Math.PI * 2);
  ctx.fillStyle = '#3F2715';
  ctx.fill();
  // 微笑
  ctx.beginPath();
  ctx.arc(-r * 0.05, -r * 0.02, r * 0.2, 0.3, Math.PI - 0.3);
  ctx.strokeStyle = '#4A2E19';
  ctx.lineWidth = 2.5;
  ctx.lineCap = 'round';
  ctx.stroke();
  // 小芽
  ctx.beginPath();
  ctx.moveTo(r * 0.05, -r * 0.98);
  ctx.quadraticCurveTo(r * 0.12, -r * 1.18, r * 0.3, -r * 1.2);
  ctx.strokeStyle = '#5E8B45';
  ctx.lineWidth = 2.4;
  ctx.stroke();
  ctx.restore();
}

function drawFooter(ctx) {
  var g = ctx.createLinearGradient(0, H - 62, 0, H);
  g.addColorStop(0, 'rgba(90,55,22,0)');
  g.addColorStop(1, 'rgba(90,55,22,0.22)');
  ctx.fillStyle = g;
  ctx.fillRect(0, H - 62, W, 62);

  drawPotato(ctx, 46, H - 30, 20);
  UI.text(ctx, CONFIG.title, 84, H - 34, 18, '#FFF4DC', 'left', 900);
  UI.text(ctx, '拇指削皮 · 越削越上头', 84, H - 12, 11, 'rgba(255,244,220,0.8)', 'left', 600);
  UI.text(ctx, '来比比谁削得薄', W - 20, H - 26, 13, '#FFF4DC', 'right', 800);
}

function drawStatsCard(ctx, x, y, w, h) {
  UI.fillRR(ctx, x, y + 3, w, h, 18, 'rgba(120,80,40,0.18)');
  UI.fillRR(ctx, x, y, w, h, 18, '#FFF8E8');
  UI.strokeRR(ctx, x, y, w, h, 18, 'rgba(150,103,52,0.3)', 2);
}

// ---------- 战报 ----------
function battleReport(summary, done, total, orderIndex) {
  var canvas = Platform.createOffscreen(W, H);
  var ctx = canvas.getContext('2d');
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  drawBg(ctx);
  drawStatsCard(ctx, 28, 24, W - 56, 254);

  UI.text(ctx, '军 需 战 报', W / 2, 62, 26, T.ink, 'center', 900);
  UI.pill(ctx, W / 2 - 58, 82, 116, 24, 'rgba(111,168,94,0.16)');
  UI.text(ctx, '第 ' + (orderIndex || 1) + ' 单 · 验收通过', W / 2, 94, 11, T.greenDark, 'center', 800);

  // 评级大徽章
  var gx = 108;
  var gy = 178;
  ctx.save();
  ctx.translate(gx, gy);
  ctx.rotate(-0.08);
  ctx.beginPath();
  ctx.arc(0, 0, 52, 0, Math.PI * 2);
  ctx.fillStyle = summary.grade.color;
  ctx.fill();
  ctx.beginPath();
  ctx.arc(0, 0, 42, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(255,255,255,0.6)';
  ctx.lineWidth = 3;
  ctx.stroke();
  UI.text(ctx, summary.grade.key, 0, 2, 50, '#FFFDF4', 'center', 900);
  ctx.restore();
  UI.text(ctx, summary.grade.name, gx, gy + 74, 14, T.inkSoft, 'center', 800);

  // 右侧数据
  var rx = 190;
  var rows = [
    ['完成土豆', done + ' / ' + total + ' 颗'],
    ['平均浪费', (summary.avgWaste * 100).toFixed(1) + '%'],
    ['S 评级', summary.sCount + ' 颗'],
    ['本单进账', '+' + summary.coins + ' 币']
  ];
  for (var i = 0; i < rows.length; i++) {
    var ry = 138 + i * 34;
    UI.text(ctx, rows[i][0], rx, ry, 13, T.inkSoft, 'left', 600);
    UI.text(ctx, rows[i][1], W - 56, ry, 16, i === 3 ? T.goldDark : T.ink, 'right', 900);
  }

  // 底部累计战绩
  var s = EconomySafe();
  var line = '累计削皮 ' + s.potatoesPeeled + ' 颗 · 冲到第 ' + s.ordersDone + ' 单';
  UI.text(ctx, line, W / 2, 306, 13, 'rgba(94,58,28,0.75)', 'center', 700);

  drawFooter(ctx);
  return canvas;
}

// economy.js 循环引用规避：只读存档，不做整库 require
function EconomySafe() {
  try {
    var raw = Platform.getStorage(CONFIG.saveKey);
    if (typeof raw === 'string') raw = JSON.parse(raw);
    return {
      potatoesPeeled: raw && raw.potatoesPeeled || 0,
      ordersDone: raw && raw.ordersDone || 0
    };
  } catch (e) {
    return { potatoesPeeled: 0, ordersDone: 0 };
  }
}

// ---------- 宣传卡（大厅分享） ----------
function promo() {
  var canvas = Platform.createOffscreen(W, H);
  var ctx = canvas.getContext('2d');
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  drawBg(ctx);

  drawPotato(ctx, W / 2, 152, 62);

  var s = EconomySafe();
  UI.text(ctx, CONFIG.title, W / 2, 246, 32, T.ink, 'center', 900);
  UI.text(ctx, CONFIG.tagline, W / 2, 280, 14, T.inkSoft, 'center', 600);
  UI.pill(ctx, W / 2 - 108, 298, 216, 30, 'rgba(255,248,232,0.85)', 'rgba(150,103,52,0.3)');
  UI.text(ctx, 'TA 已削皮 ' + s.potatoesPeeled + ' 颗 · 快来挑战', W / 2, 313, 12, T.goldDark, 'center', 800);

  drawFooter(ctx);
  return canvas;
}

module.exports = {
  W: W,
  H: H,
  battleReport: battleReport,
  promo: promo
};
