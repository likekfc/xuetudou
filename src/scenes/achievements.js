/**
 * 成就 & 图鉴：双标签滚动列表。
 * - 成就：一次性里程碑，领奖给土豆币
 * - 图鉴：土豆品种收录进度（发现即点亮）
 */
var Platform = require('../platform');
var Economy = require('../economy');
var Achievements = require('../achievements');
var Sound = require('../audio');
var UI = require('../ui');
var T = UI.T;

var CARD_H = 62;
var CARD_GAP = 8;
var GRID_H = 92;
var GRID_GAP = 9;

function AchievementsOverlay(main, onClose, tab) {
  this.main = main;
  this.onClose = onClose;
  this.closed = false;
  this.active = null;
  this.t = 0;
  this.tab = tab || 'achv'; // 'achv' | 'book'
  this.scroll = 0;
  this.scrollMax = 0;
  this.dragging = false;
  this.dragStart = null;
  this.moved = 0;
  this.layout();
}

AchievementsOverlay.prototype.layout = function () {
  var W = this.main.W;
  var H = this.main.H;
  this.W = W;
  this.H = H;
  this.x = 12;
  this.w = W - 24;
  this.pad = 14;
  this.headerH = 52;
  this.tabH = 32;
  var hMax = H - Platform.safeTop - 78;
  var achvRows = Achievements.defs.length;
  var gridRows = Math.ceil(CONFIG_TYPE_COUNT() / 2);
  var achvContent = achvRows * CARD_H + (achvRows - 1) * CARD_GAP + 30;
  var gridContent = gridRows * GRID_H + (gridRows - 1) * GRID_GAP + 30;
  var maxContent = Math.max(achvContent, gridContent);
  this.h = Math.min(hMax, this.headerH + 4 + this.tabH + 8 + maxContent);
  this.y = H - Platform.safeBottom - 12 - this.h;
  this.tabY = this.y + this.headerH + 2;
  this.listY = this.tabY + this.tabH + 8;
  this.listH = this.y + this.h - this.listY - 26;
  this.closeBtn = { x: this.x + this.w - 46, y: this.y + 10, w: 36, h: 36, action: 'close' };
  var tabW = (this.w - 28 - 16) / 3;
  this.tabAchv = { x: this.x + 14, y: this.tabY, w: tabW, h: this.tabH, action: 'tab:achv' };
  this.tabBook = { x: this.x + 14 + tabW + 8, y: this.tabY, w: tabW, h: this.tabH, action: 'tab:book' };
  this.tabRank = { x: this.x + 14 + (tabW + 8) * 2, y: this.tabY, w: tabW, h: this.tabH, action: 'tab:rank' };
  this.refresh();
};

function CONFIG_TYPE_COUNT() {
  var CONFIG = require('../config');
  return CONFIG.potatoTypes.length;
}

AchievementsOverlay.prototype.refresh = function () {
  var content;
  if (this.tab === 'achv') {
    this.items = Achievements.list();
    this.claimable = Achievements.claimableCount();
    this.grid = null;
    content = this.items.length * CARD_H + (this.items.length - 1) * CARD_GAP;
    this.list = [];
    for (var i = 0; i < this.items.length; i++) {
      var it = this.items[i];
      this.list.push({
        x: this.x + this.w - this.pad - 74,
        y: this.listY + i * (CARD_H + CARD_GAP) - this.scroll + (CARD_H - 32) / 2,
        w: 74,
        h: 32,
        action: 'claim:' + it.id,
        item: it,
        pressed: false
      });
    }
  } else if (this.tab === 'book') {
    this.items = null;
    this.claimable = 0;
    this.grid = Economy.collectionInfo();
    var rows = Math.ceil(this.grid.items.length / 2);
    content = rows * GRID_H + (rows - 1) * GRID_GAP;
    this.list = [];
  } else {
    // 排行榜：内容来自开放数据域 sharedCanvas，无本地滚动内容
    this.items = null;
    this.grid = null;
    this.claimable = 0;
    content = 0;
    this.list = [];
    this.requestRank();
  }
  this.scrollMax = Math.max(0, content - this.listH);
  if (this.scroll > this.scrollMax) this.scroll = this.scrollMax;
};

// 请求开放数据域渲染好友榜（仅微信环境生效）
AchievementsOverlay.prototype.requestRank = function () {
  // 用户拒绝微信朋友关系授权后，不再调用开放数据域
  if (Economy.s.settings.privacy === 'denied') return;
  var od = Platform.getOpenDataContext();
  if (!od) return;
  try {
    od.postMessage({
      type: 'rank',
      width: this.w - 28,
      height: this.listH,
      dpr: Math.min(Platform.dpr, 2)
    });
  } catch (e) {}
};

AchievementsOverlay.prototype.update = function (dt) {
  this.t += dt;
};

AchievementsOverlay.prototype.render = function (ctx) {
  var W = this.W;
  var H = this.H;
  UI.dim(ctx, W, H, 0.58);

  ctx.save();
  UI.shadow(ctx, 'rgba(0,0,0,0.35)', 26, 0, 10);
  UI.fillRR(ctx, this.x, this.y, this.w, this.h, 24, '#FFF8E8');
  UI.clearShadow(ctx);

  UI.fillRR(ctx, W / 2 - 20, this.y + 7, 40, 4, 2, 'rgba(126,90,56,0.22)');
  UI.text(ctx, this.tab === 'achv' ? '成就墙' : (this.tab === 'book' ? '土豆图鉴' : '好友排行'),
    this.x + 20, this.y + 32, 22, T.ink, 'left', 900);

  // 可领角标（仅成就页）
  if (this.tab === 'achv') {
    var cw = 84;
    var cx = this.x + this.w - 14 - 36 - 8 - cw;
    UI.pill(ctx, cx, this.y + 16, cw, 32, this.claimable > 0 ? 'rgba(242,184,75,0.24)' : 'rgba(255,248,232,0.95)', 'rgba(150,103,52,0.3)');
    UI.text(ctx, this.claimable > 0 ? this.claimable + ' 个可领' : '暂无可领', cx + cw / 2, this.y + 32, 12,
      this.claimable > 0 ? T.goldDark : T.inkSoft, 'center', 800);
  } else if (this.grid) {
    var bw = 104;
    var bx = this.x + this.w - 14 - 36 - 8 - bw;
    UI.pill(ctx, bx, this.y + 16, bw, 32, 'rgba(156,134,201,0.2)', 'rgba(150,103,52,0.3)');
    UI.text(ctx, '收录 ' + this.grid.got + '/' + this.grid.total, bx + bw / 2, this.y + 32, 12, '#6E5699', 'center', 800);
  }

  UI.fillRR(ctx, this.closeBtn.x, this.closeBtn.y, 36, 36, 12, 'rgba(126,90,56,0.09)');
  UI.drawIcon(ctx, 'close', this.closeBtn.x + 18, this.closeBtn.y + 18, 17, T.inkSoft);

  this.drawTab(ctx, this.tabAchv, '成就', this.tab === 'achv');
  this.drawTab(ctx, this.tabBook, '图鉴', this.tab === 'book');
  this.drawTab(ctx, this.tabRank, '排行', this.tab === 'rank');

  // 滚动区
  ctx.save();
  ctx.beginPath();
  ctx.rect(this.x + 4, this.listY - 4, this.w - 8, this.listH + 8);
  ctx.clip();

  if (this.tab === 'achv') {
    for (var i = 0; i < this.items.length; i++) {
      this.drawItem(ctx, this.items[i], this.listY + i * (CARD_H + CARD_GAP) - this.scroll);
    }
  } else if (this.tab === 'book') {
    var colW = (this.w - this.pad * 2 - GRID_GAP) / 2;
    for (var g = 0; g < this.grid.items.length; g++) {
      var col = g % 2;
      var row = Math.floor(g / 2);
      this.drawBookCard(ctx, this.grid.items[g],
        this.x + this.pad + col * (colW + GRID_GAP),
        this.listY + row * (GRID_H + GRID_GAP) - this.scroll,
        colW);
    }
  } else {
    this.drawRank(ctx);
  }
  ctx.restore();

  // 滚动条
  if (this.scrollMax > 0) {
    var trackH = this.listH - 8;
    var barH = Math.max(28, trackH * (this.listH / (this.listH + this.scrollMax)));
    var barY = this.listY + 4 + (trackH - barH) * (this.scroll / this.scrollMax);
    UI.fillRR(ctx, this.x + this.w - 6, barY, 3.5, barH, 2, 'rgba(126,90,56,0.28)');
  }

  UI.text(ctx,
    this.tab === 'achv' ? '完成成就领土豆币 · 进度实时更新'
      : (this.tab === 'book' ? '削到特殊品种就会收录 · 每单随机出现'
        : '完成订单数即上榜成绩 · 微信好友可见'),
    W / 2, this.y + this.h - 12, 9, 'rgba(126,90,56,0.55)', 'center', 600);
  ctx.restore();
};

// 好友榜：把开放数据域 sharedCanvas 画进卡片区域
AchievementsOverlay.prototype.drawRank = function (ctx) {
  var x = this.x + this.pad;
  var w = this.w - this.pad * 2;
  var denied = Economy.s.settings.privacy === 'denied';
  var od = denied ? null : Platform.getOpenDataContext();
  if (od && od.canvas && od.canvas.width > 1) {
    ctx.drawImage(od.canvas, x, this.listY - this.scroll, w, this.listH);
    return;
  }
  // 非微信环境 / 拒绝授权 / 未开放：占位说明
  UI.fillRR(ctx, x, this.listY - this.scroll, w, this.listH, 14, '#F1E7D2');
  UI.strokeRR(ctx, x, this.listY - this.scroll, w, this.listH, 14, 'rgba(150,103,52,0.15)', 1.2);
  UI.drawIcon(ctx, denied ? 'gear' : 'share', x + w / 2, this.listY - this.scroll + this.listH / 2 - 26, 26, T.inkSoft);
  UI.text(ctx, denied ? '未授权好友关系，排行榜已关闭' : '好友排行需要在微信内查看',
    x + w / 2, this.listY - this.scroll + this.listH / 2 + 8, 12.5, T.inkSoft, 'center', 800);
  UI.text(ctx, denied ? '可在右上角「···」设置中重新授权' : '完成订单越多，排名越高',
    x + w / 2, this.listY - this.scroll + this.listH / 2 + 30, 10, 'rgba(126,90,56,0.6)', 'center', 600);
};

AchievementsOverlay.prototype.drawTab = function (ctx, r, label, active) {
  UI.fillRR(ctx, r.x, r.y, r.w, r.h, 11, active ? '#FFF3D6' : 'rgba(126,90,56,0.07)');
  if (active) UI.strokeRR(ctx, r.x, r.y, r.w, r.h, 11, 'rgba(242,184,75,0.85)', 1.6);
  UI.text(ctx, label, r.x + r.w / 2, r.y + r.h / 2, 12.5, active ? T.ink : T.inkSoft, 'center', active ? 900 : 700);
};

// 品种小图：颜色渐变土豆形
AchievementsOverlay.prototype.drawPotatoSwatch = function (ctx, x, y, r, colors, golden, unknown) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(1.15, 0.95);
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  if (unknown) {
    ctx.fillStyle = 'rgba(126,90,56,0.12)';
    ctx.fill();
    ctx.restore();
    return;
  }
  var g = ctx.createLinearGradient(-r, -r, r, r);
  if (colors) {
    g.addColorStop(0, colors.top);
    g.addColorStop(0.55, colors.mid);
    g.addColorStop(1, colors.bottom);
  } else if (golden) {
    g.addColorStop(0, '#F5D06B');
    g.addColorStop(0.55, '#E2AC3F');
    g.addColorStop(1, '#B97C1F');
  } else {
    g.addColorStop(0, '#C98F5B');
    g.addColorStop(0.55, '#B0743E');
    g.addColorStop(1, '#82501F');
  }
  ctx.fillStyle = g;
  ctx.fill();
  ctx.strokeStyle = 'rgba(70,40,15,0.3)';
  ctx.lineWidth = 1.4;
  ctx.stroke();
  // 芽眼
  ctx.beginPath();
  ctx.arc(-r * 0.3, -r * 0.25, r * 0.14, 0, Math.PI * 2);
  ctx.arc(r * 0.22, r * 0.1, r * 0.11, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(70,38,12,0.5)';
  ctx.fill();
  ctx.restore();
};

AchievementsOverlay.prototype.drawBookCard = function (ctx, it, x, y, w) {
  UI.fillRR(ctx, x, y, w, GRID_H, 14, it.found ? '#F8EBCE' : '#F1E7D2');
  UI.strokeRR(ctx, x, y, w, GRID_H, 14, it.found ? (it.golden ? 'rgba(242,184,75,0.7)' : 'rgba(150,103,52,0.24)') : 'rgba(150,103,52,0.12)', 1.2);

  this.drawPotatoSwatch(ctx, x + w / 2, y + 34, 20, it.colors, it.golden, !it.found);

  UI.text(ctx, it.found ? it.name : '？？？', x + w / 2, y + 62, 12.5, it.found ? T.ink : 'rgba(74,46,25,0.45)', 'center', 900);
  if (it.found) {
    UI.text(ctx, it.count > 1 ? it.desc + ' · ×' + it.count : it.desc, x + w / 2, y + 78, 8.5, T.inkSoft, 'center', 600);
  } else {
    UI.text(ctx, '削到一次就收录', x + w / 2, y + 78, 8.5, 'rgba(126,90,56,0.5)', 'center', 600);
  }
};

AchievementsOverlay.prototype.drawItem = function (ctx, it, cy) {
  var x = this.x + this.pad;
  var w = this.w - this.pad * 2;

  UI.fillRR(ctx, x, cy, w, CARD_H, 14, it.canClaim ? '#FEF0D3' : (it.claimed ? '#F1E9D6' : '#F8EBCE'));
  UI.strokeRR(ctx, x, cy, w, CARD_H, 14,
    it.canClaim ? 'rgba(242,184,75,0.85)' : 'rgba(150,103,52,0.2)', it.canClaim ? 1.6 : 1.2);

  var ir = 19;
  var icx = x + 30;
  var icy = cy + CARD_H / 2;
  ctx.beginPath();
  ctx.arc(icx, icy, ir, 0, Math.PI * 2);
  ctx.fillStyle = it.claimed ? 'rgba(184,122,66,0.10)' : (it.canClaim ? 'rgba(242,184,75,0.3)' : 'rgba(184,122,66,0.16)');
  ctx.fill();
  ctx.save();
  if (it.claimed) ctx.globalAlpha = 0.45;
  UI.drawIcon(ctx, it.icon, icx, icy, ir * 1.15, it.canClaim ? T.goldDark : T.ink);
  ctx.restore();

  var tx = x + 58;
  UI.text(ctx, it.name, tx, cy + 16, 13.5, it.claimed ? 'rgba(74,46,25,0.5)' : T.ink, 'left', 900);
  UI.text(ctx, it.desc, tx, cy + 33, 9.5, T.inkSoft, 'left', 600);

  var pw = 110;
  var px = tx;
  var py = cy + 45;
  UI.bar(ctx, px, py, pw, 5, it.done ? 1 : it.cur / it.need,
    it.canClaim ? 'rgba(242,184,75,0.9)' : 'rgba(111,168,94,0.8)', 'rgba(126,90,56,0.16)', 2.5);
  UI.text(ctx, it.done ? '已完成' : (it.cur + '/' + it.need), px + pw + 7, py + 3.5, 9, T.inkSoft, 'left', 700);

  var btn = null;
  for (var k = 0; k < this.list.length; k++) {
    if (this.list[k].action === 'claim:' + it.id) { btn = this.list[k]; break; }
  }
  if (btn) {
    var label = it.claimed ? '已领取' : (it.canClaim ? '领 ' + it.reward : '未达成');
    var kind = it.claimed ? 'secondary' : (it.canClaim ? 'gold' : 'secondary');
    var b = UI.makeButton({
      x: btn.x, y: btn.y, w: btn.w, h: btn.h, radius: 12,
      icon: it.claimed ? 'check' : 'coin', iconSize: 13,
      label: label, kind: kind, size: 10.5, enabled: it.canClaim
    });
    b.pressed = btn.pressed;
    UI.button(ctx, b);
  }
};

AchievementsOverlay.prototype.onDown = function (p) {
  this.active = null;
  this.dragging = true;
  this.dragStart = { y: p.y, scroll: this.scroll };
  this.moved = 0;
  if (UI.hit(this.closeBtn, p.x, p.y)) { this.active = this.closeBtn; return; }
  if (UI.hit(this.tabAchv, p.x, p.y)) { this.active = this.tabAchv; return; }
  if (UI.hit(this.tabBook, p.x, p.y)) { this.active = this.tabBook; return; }
  if (UI.hit(this.tabRank, p.x, p.y)) { this.active = this.tabRank; return; }
  for (var i = 0; i < this.list.length; i++) {
    var b = this.list[i];
    if (b.item && b.item.canClaim && UI.hit(b, p.x, p.y)) { this.active = b; b.pressed = true; Sound.tap(); return; }
  }
};

AchievementsOverlay.prototype.onMove = function (p) {
  if (!this.dragging || !this.dragStart) return;
  var dy = this.dragStart.y - p.y;
  this.moved = Math.abs(dy);
  this.scroll = Math.max(0, Math.min(this.scrollMax, this.dragStart.scroll + dy));
  if (this.moved > 6 && this.active && this.active.action && this.active.action.indexOf('claim:') === 0) {
    this.active.pressed = false;
    this.active = null;
  }
};

AchievementsOverlay.prototype.onUp = function (p) {
  this.dragging = false;
  var a = this.active;
  this.active = null;
  if (a && a.pressed) a.pressed = false;
  if (!a || this.moved > 6 || !UI.hit(a, p.x, p.y)) return;

  if (a.action === 'close') {
    this.closed = true;
    if (this.onClose) this.onClose();
  } else if (a.action === 'tab:achv' || a.action === 'tab:book' || a.action === 'tab:rank') {
    var tab = a.action === 'tab:achv' ? 'achv' : (a.action === 'tab:book' ? 'book' : 'rank');
    if (this.tab !== tab) {
      this.tab = tab;
      this.scroll = 0;
      Sound.tap();
      this.refresh();
    }
  } else if (a.action.indexOf('claim:') === 0) {
    this.claim(a.action.slice(6));
  }
};

AchievementsOverlay.prototype.claim = function (id) {
  var r = Achievements.claim(id);
  if (r.ok) {
    Sound.coin();
    Platform.haptic('medium');
    this.main.notify('成就达成 +' + r.reward + ' 土豆币');
    this.refresh();
  }
};

module.exports = AchievementsOverlay;
