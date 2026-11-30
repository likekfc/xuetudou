/**
 * 军需商店：装备升级 + 免费补给箱（激励视频）。
 */
var CONFIG = require('../config');
var Platform = require('../platform');
var Economy = require('../economy');
var Ads = require('../ads');
var Sound = require('../audio');
var UI = require('../ui');
var T = UI.T;

function fmtMs(ms) {
  var s = Math.ceil(ms / 1000);
  var h = Math.floor(s / 3600);
  var m = Math.floor((s % 3600) / 60);
  var sec = s % 60;
  function p(n) { return n < 10 ? '0' + n : '' + n; }
  return h > 0 ? h + ':' + p(m) + ':' + p(sec) : p(m) + ':' + p(sec);
}

function ShopOverlay(main, onClose, focusId) {
  this.main = main;
  this.onClose = onClose;
  this.focusId = focusId || null;
  this.closed = false;
  this.active = null;
  this.t = 0;
  this.tab = 'gear'; // 'gear' 装备升级 | 'tools' 削皮工具
  this.layout();
}

ShopOverlay.prototype.layout = function () {
  var W = this.main.W;
  var H = this.main.H;
  this.W = W;
  this.H = H;
  this.x = 12;
  this.w = W - 24;
  this.pad = 14;
  this.headerH = 52;
  this.tabH = 34;
  this.chestH = 62;
  this.cardGap = 7;
  // 两个标签页行数取大值，切换时高度不跳动
  var rows = Math.max(CONFIG.upgrades.length, CONFIG.tools.length);
  var hMax = H - Platform.safeTop - 78;
  var fixed = this.headerH + 4 + this.tabH + 8 + this.chestH + 10 + (rows - 1) * this.cardGap + 30 + 16;
  this.cardH = Math.max(52, Math.min(70, (hMax - fixed) / rows));
  var content = fixed + rows * this.cardH;
  this.h = Math.min(hMax, content);
  this.y = H - Platform.safeBottom - 12 - this.h;
  this.tabY = this.y + this.headerH + 2;
  this.chestY = this.tabY + this.tabH + 8;
  // 无真实广告时不渲染免费补给箱，装备列表紧贴标签页，避免留空洞
  this.listY = Ads.canShowRewarded() ? (this.chestY + this.chestH + 10) : (this.chestY + 4);
  this.refresh();
};

ShopOverlay.prototype.refresh = function () {
  var list = [];
  var chest = Economy.chestInfo();
  this.chest = chest;

  var tabW = (this.w - 28 - 8) / 2;
  this.tabGear = { x: this.x + 14, y: this.tabY, w: tabW, h: this.tabH, action: 'tab:gear' };
  this.tabTools = { x: this.x + 14 + tabW + 8, y: this.tabY, w: tabW, h: this.tabH, action: 'tab:tools' };

  this.closeBtn = { x: this.x + this.w - 46, y: this.y + 10, w: 36, h: 36, action: 'close' };
  this.chestBtn = {
    x: this.x + this.w - 14 - 88, y: this.chestY + 15, w: 88, h: 32,
    action: 'chest', pressed: false, enabled: chest.ready
  };

  if (this.tab === 'gear') {
    if (Ads.canShowRewarded()) list.push(this.chestBtn);
    var defs = CONFIG.upgrades;
    for (var i = 0; i < defs.length; i++) {
      var d = defs[i];
      var cost = Economy.upgradeCost(d.id);
      var lv = Economy.level(d.id);
      var cy = this.listY + i * (this.cardH + this.cardGap);
      list.push({
        x: this.x + this.w - 14 - 92,
        y: cy + (this.cardH - 32) / 2,
        w: 92,
        h: 32,
        action: 'buy:' + d.id,
        id: d.id,
        cost: cost,
        level: lv,
        max: lv >= d.max,
        affordable: cost !== null && Economy.s.coins >= cost,
        pressed: false
      });
    }
  } else {
    var tools = Economy.toolList();
    this.tools = tools;
    for (var k = 0; k < tools.length; k++) {
      var t = tools[k];
      var ty = this.listY + k * (this.cardH + this.cardGap);
      list.push({
        x: this.x + this.w - 14 - 92,
        y: ty + (this.cardH - 32) / 2,
        w: 92,
        h: 32,
        action: 'toolbuy:' + t.id,
        id: t.id,
        tool: t,
        max: t.unlocked && t.cost === null,
        affordable: t.cost !== null && t.affordable,
        enabled: t.unlocked && t.cost !== null && t.affordable,
        pressed: false
      });
    }
  }
  this.list = list;
};

ShopOverlay.prototype.render = function (ctx) {
  var W = this.W;
  var H = this.H;
  UI.dim(ctx, W, H, 0.58);

  ctx.save();
  UI.shadow(ctx, 'rgba(0,0,0,0.35)', 26, 0, 10);
  UI.fillRR(ctx, this.x, this.y, this.w, this.h, 24, '#FFF8E8');
  UI.clearShadow(ctx);

  // 顶部拖拽条
  UI.fillRR(ctx, W / 2 - 20, this.y + 7, 40, 4, 2, 'rgba(126,90,56,0.22)');

  // 标题
  UI.text(ctx, '军需商店', this.x + 20, this.y + 32, 22, T.ink, 'left', 900);
  var cw = 100;
  var cx = this.x + this.w - 14 - 36 - 8 - cw;
  UI.pill(ctx, cx, this.y + 16, cw, 32, 'rgba(255,248,232,0.95)', 'rgba(150,103,52,0.3)');
  UI.drawCoin(ctx, cx + 18, this.y + 32, 10);
  UI.text(ctx, String(Economy.s.coins), cx + cw - 10, this.y + 32, 15, T.ink, 'right', 800);

  // 关闭
  UI.fillRR(ctx, this.closeBtn.x, this.closeBtn.y, 36, 36, 12, 'rgba(126,90,56,0.09)');
  UI.drawIcon(ctx, 'close', this.closeBtn.x + 18, this.closeBtn.y + 18, 17, T.inkSoft);

  // 标签页
  this.drawTab(ctx, this.tabGear, '装备升级', this.tab === 'gear');
  this.drawTab(ctx, this.tabTools, '削皮工具', this.tab === 'tools');

  if (this.tab === 'gear') {
    if (Ads.canShowRewarded()) {
      // 免费补给箱
      var gx = this.x + 14;
      var gy = this.chestY;
      var gw = this.w - 28;
      var gg = ctx.createLinearGradient(gx, gy, gx + gw, gy);
      gg.addColorStop(0, '#FBE3AE');
      gg.addColorStop(1, '#F3C97C');
      UI.fillRR(ctx, gx, gy, gw, this.chestH, 16, gg);
      UI.strokeRR(ctx, gx, gy, gw, this.chestH, 16, 'rgba(201,139,36,0.35)', 1);
      UI.drawIcon(ctx, 'gift', gx + 30, gy + this.chestH / 2, 26, '#B76A4A');
      UI.text(ctx, '免费补给箱', gx + 52, gy + 22, 14, '#7A4A22', 'left', 900);
      UI.text(ctx, this.chest.ready ? '看视频领 ' + CONFIG.chest.minCoins + '-' + CONFIG.chest.maxCoins + ' 土豆币' : fmtMs(this.chest.remainMs) + ' 后可再领',
        gx + 52, gy + 42, 10, 'rgba(122,74,34,0.8)', 'left', 600);

      var cb = UI.makeButton({
        x: this.chestBtn.x, y: this.chestBtn.y, w: this.chestBtn.w, h: this.chestBtn.h,
        radius: 11, label: this.chest.ready ? '看视频' : '冷却中',
        kind: 'gold', size: 11, enabled: this.chest.ready
      });
      cb.pressed = this.chestBtn.pressed;
      UI.button(ctx, cb);
    }
  } else {
    // 工具说明卡
    var tx0 = this.x + 14;
    var ty0 = this.chestY;
    var tw0 = this.w - 28;
    UI.fillRR(ctx, tx0, ty0, tw0, this.chestH, 14, 'rgba(184,122,66,0.10)');
    UI.strokeRR(ctx, tx0, ty0, tw0, this.chestH, 14, 'rgba(150,103,52,0.22)', 1);
    UI.drawIcon(ctx, 'knife', tx0 + 30, ty0 + this.chestH / 2, 24, '#8B4513');
    UI.text(ctx, '工具靠完成任务解锁', tx0 + 52, ty0 + 24, 13, T.ink, 'left', 900);
    UI.text(ctx, '解锁后用土豆币升级，手感会越用越顺', tx0 + 52, ty0 + 43, 10, T.inkSoft, 'left', 600);
  }

  if (this.tab === 'gear') {
    // 装备列表
    for (var i = 0; i < CONFIG.upgrades.length; i++) {
      var d = CONFIG.upgrades[i];
      var cy = this.listY + i * (this.cardH + this.cardGap);
      var focused = this.focusId === d.id;
      UI.fillRR(ctx, this.x + 14, cy, this.w - 28, this.cardH, 14, focused ? '#FEF0D3' : '#F8EBCE');
      UI.strokeRR(ctx, this.x + 14, cy, this.w - 28, this.cardH, 14, focused ? 'rgba(242,184,75,0.8)' : 'rgba(150,103,52,0.2)', 1.2);

      // icon
      var ir = Math.min(20, this.cardH * 0.32);
      ctx.beginPath();
      ctx.arc(this.x + 40, cy + this.cardH / 2, ir, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(184,122,66,0.14)';
      ctx.fill();
      UI.drawIcon(ctx, d.icon, this.x + 40, cy + this.cardH / 2, ir * 1.15, T.ink);

      var lv = Economy.level(d.id);
      var nameY = this.cardH >= 66 ? cy + 18 : cy + this.cardH / 2 - 8;
      var effectY = this.cardH >= 66 ? cy + 36 : cy + this.cardH / 2 + 9;
      UI.text(ctx, d.name, this.x + 66, nameY, 14, T.ink, 'left', 900);
      var nameW = UI.measure(ctx, d.name, 14, 900);
      UI.pill(ctx, this.x + 66 + nameW + 7, nameY - 8, 34, 17, 'rgba(111,168,94,0.16)');
      UI.text(ctx, 'Lv.' + lv, this.x + 66 + nameW + 24, nameY - 0, 9.5, T.greenDark, 'center', 800);

      UI.text(ctx, Economy.effectText(d.id), this.x + 66, effectY, 10, T.inkSoft, 'left', 600);
      if (this.cardH >= 66) UI.text(ctx, d.brief, this.x + 66, cy + 51, 9, 'rgba(126,90,56,0.7)', 'left', 600);

      var b = null;
      for (var k = 0; k < this.list.length; k++) {
        if (this.list[k].action === 'buy:' + d.id) { b = this.list[k]; break; }
      }
      if (b) {
        var label = b.max ? '已满级' : (b.cost != null ? '升级 ' + b.cost : '—');
        var kind = b.max ? 'secondary' : (b.affordable ? 'primary' : 'secondary');
        var btn = UI.makeButton({
          x: b.x, y: b.y, w: b.w, h: b.h, radius: 12,
          label: label, kind: kind, size: 11, enabled: !b.max && b.affordable
        });
        btn.pressed = b.pressed;
        UI.button(ctx, btn);
      }
    }
  } else {
    // 工具列表
    var tools = this.tools || Economy.toolList();
    for (var ti = 0; ti < tools.length; ti++) {
      var t = tools[ti];
      var ty = this.listY + ti * (this.cardH + this.cardGap);
      var cardX = this.x + 14;
      var cardW = this.w - 28;

      UI.fillRR(ctx, cardX, ty, cardW, this.cardH, 14, t.unlocked ? '#F8EBCE' : '#F1E7D2');
      UI.strokeRR(ctx, cardX, ty, cardW, this.cardH, 14,
        t.unlocked ? 'rgba(150,103,52,0.24)' : 'rgba(150,103,52,0.14)', 1.2);

      var ir2 = Math.min(20, this.cardH * 0.32);
      ctx.beginPath();
      ctx.arc(this.x + 40, ty + this.cardH / 2, ir2, 0, Math.PI * 2);
      ctx.fillStyle = t.unlocked ? 'rgba(184,122,66,0.16)' : 'rgba(126,90,56,0.10)';
      ctx.fill();
      ctx.save();
      if (!t.unlocked) ctx.globalAlpha = 0.45;
      UI.drawIcon(ctx, t.icon, this.x + 40, ty + this.cardH / 2, ir2 * 1.2, T.ink);
      ctx.restore();

      var tNameY = this.cardH >= 66 ? ty + 18 : ty + this.cardH / 2 - 8;
      var tSubY = this.cardH >= 66 ? ty + 35 : ty + this.cardH / 2 + 9;
      var tDescY = ty + 51;

      UI.text(ctx, t.name, this.x + 66, tNameY, 14, t.unlocked ? T.ink : 'rgba(74,46,25,0.55)', 'left', 900);
      var tNameW = UI.measure(ctx, t.name, 14, 900);
      if (t.unlocked) {
        UI.pill(ctx, this.x + 66 + tNameW + 7, tNameY - 8, 34, 17, 'rgba(111,168,94,0.16)');
        UI.text(ctx, 'Lv.' + t.level, this.x + 66 + tNameW + 24, tNameY, 9.5, T.greenDark, 'center', 800);
        UI.text(ctx, Economy.toolEffectText(t.id), this.x + 66, tSubY, 9.5, T.inkSoft, 'left', 600);
        if (this.cardH >= 66) UI.text(ctx, t.desc, this.x + 66, tDescY, 9, 'rgba(126,90,56,0.7)', 'left', 600);
      } else {
        UI.text(ctx, '解锁：' + t.unlock.text, this.x + 66, tSubY, 9.5, 'rgba(126,90,56,0.85)', 'left', 600);
        // 进度条
        if (this.cardH >= 62) {
          var pw = 96;
          var px = this.x + 66;
          var py = ty + 46;
          UI.bar(ctx, px, py, pw, 5, t.unlock.need ? t.unlock.cur / t.unlock.need : 0,
            'rgba(201,139,36,0.85)', 'rgba(126,90,56,0.16)', 2.5);
          UI.text(ctx, t.unlock.cur + '/' + t.unlock.need, px + pw + 8, py + 4, 9, T.inkSoft, 'left', 700);
        }
      }

      var tb2 = null;
      for (var k2 = 0; k2 < this.list.length; k2++) {
        if (this.list[k2].action === 'toolbuy:' + t.id) { tb2 = this.list[k2]; break; }
      }
      if (tb2) {
        var tlabel = !t.unlocked ? '未解锁' : (tb2.max ? '已满级' : ('升级 ' + tb2.cost));
        var tkind = tb2.enabled ? 'primary' : 'secondary';
        var tbtn = UI.makeButton({
          x: tb2.x, y: tb2.y, w: tb2.w, h: tb2.h, radius: 12,
          label: tlabel, kind: tkind, size: 11, enabled: !!tb2.enabled
        });
        tbtn.pressed = tb2.pressed;
        UI.button(ctx, tbtn);
      }
    }
  }

  UI.text(ctx, '装备永久生效 · 广告收入用于军需处运转', W / 2, this.y + this.h - 12, 9, 'rgba(126,90,56,0.55)', 'center', 600);
  ctx.restore();
};

// 标签按钮
ShopOverlay.prototype.drawTab = function (ctx, r, label, active) {
  UI.fillRR(ctx, r.x, r.y, r.w, r.h, 11, active ? '#FFF3D6' : 'rgba(126,90,56,0.07)');
  if (active) UI.strokeRR(ctx, r.x, r.y, r.w, r.h, 11, 'rgba(242,184,75,0.85)', 1.6);
  UI.text(ctx, label, r.x + r.w / 2, r.y + r.h / 2, 12.5, active ? T.ink : T.inkSoft, 'center', active ? 900 : 700);
};

ShopOverlay.prototype.update = function (dt) {
  this.t += dt;
};

ShopOverlay.prototype.onDown = function (p) {
  this.active = null;
  if (UI.hit(this.closeBtn, p.x, p.y)) { this.active = this.closeBtn; return; }
  if (UI.hit(this.tabGear, p.x, p.y)) { this.active = this.tabGear; return; }
  if (UI.hit(this.tabTools, p.x, p.y)) { this.active = this.tabTools; return; }
  for (var i = 0; i < this.list.length; i++) {
    var b = this.list[i];
    if (b.enabled !== false && UI.hit(b, p.x, p.y)) { this.active = b; b.pressed = true; Sound.tap(); return; }
  }
};

ShopOverlay.prototype.onUp = function (p) {
  var a = this.active;
  this.active = null;
  if (a) a.pressed = false;
  if (!a || !UI.hit(a, p.x, p.y)) return;

  if (a.action === 'close') {
    this.closed = true;
    if (this.onClose) this.onClose();
  } else if (a.action === 'tab:gear' || a.action === 'tab:tools') {
    var tab = a.action === 'tab:gear' ? 'gear' : 'tools';
    if (this.tab !== tab) {
      this.tab = tab;
      Sound.tap();
      this.refresh();
    }
  } else if (a.action === 'chest') {
    this.claimChest();
  } else if (a.action.indexOf('toolbuy:') === 0) {
    this.buyTool(a.action.slice(8));
  } else if (a.action.indexOf('buy:') === 0) {
    this.buy(a.action.slice(4));
  }
};

ShopOverlay.prototype.claimChest = function () {
  if (!Ads.canShowRewarded()) return;
  var self = this;
  var info = Economy.chestInfo();
  if (!info.ready) { this.main.notify('补给箱还在冷却中'); return; }
  this.main.rewarded('free_chest', function () {
    var r = Economy.claimChest();
    if (r.ok) {
      Sound.coin();
      self.main.notify('补给箱 +' + r.coins + ' 土豆币');
      self.refresh();
    }
  });
};

ShopOverlay.prototype.buy = function (id) {
  var r = Economy.buyUpgrade(id);
  if (r.ok) {
    Sound.upgrade();
    Platform.haptic('medium');
    this.main.notify('升级成功 · Lv.' + r.level);
    this.refresh();
  } else if (r.reason === 'coins') {
    this.main.notify('土豆币不够，还差 ' + (r.cost - Economy.s.coins));
	} else if (r.reason === 'max') {
    this.main.notify('已经满级了');
  }
};

ShopOverlay.prototype.buyTool = function (id) {
  var r = Economy.buyToolUpgrade(id);
  if (r.ok) {
    Sound.upgrade();
    Platform.haptic('medium');
    this.main.notify('工具升级成功 · Lv.' + r.level);
    this.refresh();
  } else if (r.reason === 'locked') {
    this.main.notify('还没解锁这个工具');
  } else if (r.reason === 'coins') {
    this.main.notify('土豆币不够，还差 ' + (r.cost - Economy.s.coins));
  } else if (r.reason === 'max') {
    this.main.notify('这个工具已经满级了');
  }
};

module.exports = ShopOverlay;
