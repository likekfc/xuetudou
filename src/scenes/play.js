/**
 * 削皮玩法：滑动擦除土豆皮，控制浪费，限时交单。
 */
var CONFIG = require('../config');
var Platform = require('../platform');
var Economy = require('../economy');
var Ads = require('../ads');
var Sound = require('../audio');
var UI = require('../ui');
var T = UI.T;
var Potato = require('../potato');
var FX = require('../fx');
var render3d = require('../render3d');
var ShareCard = require('../shareCard');

function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
function fmtTime(s) {
  s = Math.max(0, Math.ceil(s));
  var m = Math.floor(s / 60);
  var ss = s % 60;
  return m + ':' + (ss < 10 ? '0' : '') + ss;
}
function easeOutBack(x) {
  var c1 = 1.70158;
  var c3 = c1 + 1;
  return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
}

function PlayScene(main) {
  this.main = main;
  this._3d = !!main._3dOk;
  this.order = Economy.nextOrder();
  this.effects = Economy.effects();
  this.results = [];
  this.index = 0;
  this.timeLeft = this.order.timeLimit;
  this.timerStarted = false;
  this.t = 0;
  this.fx = new FX();
  this.dragging = false;
  this.rotating = false;
  this.pressedAction = null;
  this.overlayT = 0;
  this.serveT = 0;
  this.leaving = false;
  this.revived = false;
  this.doubled = false;
  this.summary = null;
  this.targetCoins = 0;
  this.coinShown = 0;
  this.wasteFlash = 0;
  this.peelHapticT = 0;
  this.wasteTextT = 0;
  this.targetNotified = false;
  this.hintT = 0;
  this.lastPoint = null;
  this.tutorial = !Economy.s.tutorialDone;
  this.state = this.tutorial ? 'tutorial' : 'play';
  // 当前工具：读存档，未解锁则回落到削皮刀
  var savedTool = Economy.s.lastTool || 'knife';
  this._tool = Economy.toolUnlocked(savedTool) ? savedTool : 'knife';
  this._toolFx = Economy.toolEffects(this._tool);
  this.layout();
  this.spawnPotato(0);
  this.state = this.tutorial ? 'tutorial' : 'play';
}

PlayScene.prototype.enter = function () {
  Ads.hideBanner();
  if (this._3d) {
    render3d.setPotatoVisible(true);
    // setPotatoVisible 内部会 resetSkin(false)，这里按当前品种重新上色
    if (this.currentVariety) {
      render3d.resetSkin(!!this.currentGolden, this.currentVariety.colors);
    }
    render3d.setClearColor(0xFBF1D9, 1);
    render3d.setTool(this._tool);
  }
};

PlayScene.prototype.onHide = function () {
  if (this.state === 'play') this.openPause();
  Economy.save();
  if (this._3d) render3d.setPotatoVisible(false);
};

PlayScene.prototype.layout = function () {
  var W = this.main.W;
  var H = this.main.H;
  var st = Platform.safeTop;
  var sb = Platform.safeBottom;
  this.W = W;
  this.H = H;
  this.safeTop = st;
  this.safeBottom = sb;
  this.R = Math.min(W * 0.31, H * 0.16, 132);
  this.cx = W / 2;
  this.cy = st + H * 0.42;
  this.boardY = this.cy + this.R * 0.92;

  this.progressW = Math.min(W - 32, 322);
  this.progressH = 100;
  this.progressX = (W - this.progressW) / 2;
  this.progressY = this.boardY + this.R * 0.34 + 10;

  this.pauseBtn = { x: 16, y: st + 10, w: 42, h: 42 };
  this.completeBtn = { x: (W - 200) / 2, y: this.progressY - 64, w: 200, h: 52 };

  // 结果卡
  var rw = Math.min(W - 36, 344);
  var rh = Math.min(480, H - 56);
  this.resultCard = { x: (W - rw) / 2, y: (H - rh) / 2, w: rw, h: rh };
  var adAvail = Ads.canShowRewarded();
  // 无真实广告时隐藏「看视频翻倍」入口，把下方按钮上移避免留空
  var ry = this.resultCard.y;
  this.resultDoubleBtn = { x: this.resultCard.x + 20, y: ry + 318, w: rw - 40, h: 44, action: 'double', pressed: false };
  this.resultNextBtn = { x: this.resultCard.x + 20, y: ry + (adAvail ? 370 : 318), w: rw - 40, h: 48, action: 'next', pressed: false };
  // 底部一行两个：「晒战报」+「回大厅」
  var halfW = (rw - 40 - 10) / 2;
  var footY = ry + (adAvail ? 426 : 372);
  this.resultShareBtn = { x: this.resultCard.x + 20, y: footY, w: halfW, h: 38, action: 'shareReport', pressed: false };
  this.resultHomeBtn = { x: this.resultCard.x + 20 + halfW + 10, y: footY, w: halfW, h: 38, action: 'home', pressed: false };

  // 暂停卡
  var pw = Math.min(W - 44, 320);
  var ph = 316;
  this.pauseCard = { x: (W - pw) / 2, y: (H - ph) / 2, w: pw, h: ph };
  this.pauseResumeBtn = { x: this.pauseCard.x + 24, y: this.pauseCard.y + 138, w: pw - 48, h: 48, action: 'resume', pressed: false };
  this.pauseRestartBtn = { x: this.pauseCard.x + 24, y: this.pauseCard.y + 196, w: pw - 48, h: 44, action: 'restart', pressed: false };
  this.pauseHomeBtn = { x: this.pauseCard.x + 24, y: this.pauseCard.y + 250, w: pw - 48, h: 40, action: 'home', pressed: false };

  // 失败卡
  var fw = Math.min(W - 44, 330);
  var fh = 336;
  this.failCard = { x: (W - fw) / 2, y: (H - fh) / 2, w: fw, h: fh };
  // 无真实广告时隐藏「看视频加时」入口，重排重玩/回大厅按钮
  var fy = this.failCard.y;
  this.failReviveBtn = { x: this.failCard.x + 24, y: fy + 164, w: fw - 48, h: 46, action: 'revive', pressed: false };
  this.failRestartBtn = { x: this.failCard.x + 24, y: fy + (adAvail ? 218 : 164), w: fw - 48, h: 44, action: 'restart', pressed: false };
  this.failHomeBtn = { x: this.failCard.x + 24, y: fy + (adAvail ? 272 : 222), w: fw - 48, h: 38, action: 'home', pressed: false };

  // 教学卡
  var tw = Math.min(W - 44, 330);
  var th = 336;
  this.tutorialCard = { x: (W - tw) / 2, y: (H - th) / 2, w: tw, h: th };
  this.tutorialBtn = { x: this.tutorialCard.x + 24, y: this.tutorialCard.y + th - 70, w: tw - 48, h: 46, action: 'tutorialStart', pressed: false };

  // 工具选择栏（3D 模式专用，4 格：刀 / 叉子 / 刨丝器 / 钢丝球）
  var btnSq = 56;
  var gap = 10;
  var tools = CONFIG.tools;
  var totalW = btnSq * tools.length + gap * (tools.length - 1);
  var startX = (W - totalW) / 2;
  var toolY = this.progressY + this.progressH + 18;
  // 兜底：工具栏底部（含名称）不能掉出屏幕。放不下时整体上移状态卡，而不是让工具栏压住卡片
  var toolMax = H - sb - btnSq - 30;
  if (toolY > toolMax) {
    var shift = toolY - toolMax;
    toolY = toolMax;
    this.progressY -= shift;
    this.completeBtn.y = this.progressY - 64;
  }
  this.toolBtns = [];
  for (var ti = 0; ti < tools.length; ti++) {
    this.toolBtns.push({
      id: tools[ti].id,
      label: tools[ti].name,
      x: startX + ti * (btnSq + gap),
      y: toolY,
      w: btnSq,
      h: btnSq,
      pressed: false
    });
  }

  // 尺寸变化后重排：2D 土豆的网格是按 cx/cy 预生成的，必须一起重建，
  // 否则触摸坐标和统计网格对不上，削皮不涨进度。
  if (this.potato) this.spawnPotato(this.index);
};

PlayScene.prototype.spawnPotato = function (i) {
  if (this.potato) this.potato.dispose();
  var golden = this.order.goldenIndex === i;
  // 品种：金土豆由订单固定，其余按权重随机
  var vt = golden ? Economy.varietyDef('golden') : Economy.pickVariety((this.order.index * 104729 + i * 7919 + 7) >>> 0);
  this.currentVariety = vt;
  Economy.discover(vt.id);
  var sizeMul = vt.size || 1;
  var target = golden ? CONFIG.order.goldenPeel : this.order.target;
  var seed = (Platform.now() + i * 7919 + this.order.index * 104729) >>> 0;
  this.potato = new Potato({
    cx: this.cx,
    cy: this.cy,
    R: this.R * sizeMul * (0.97 + (i % 3) * 0.015),
    dpr: this.main.dpr,
    skipSkinDraw: this._3d,
    golden: golden,
    colors: vt.colors,
    target: target,
    brush: this.effects.brush,
    wasteDepth: this.effects.wasteDepth,
    seed: seed
  });
  this.currentGolden = golden;
  this.currentTarget = target;
  this.targetNotified = false;
  this.serveT = 0;
  this.dragging = false;
  this.rotating = false;
  this.lastPoint = null;
  if (this._3d) render3d.resetPotatoRotation(seed);

  // 工具手感：笔宽决定削净速度，浪费阈值决定多容易伤到果肉
  this._toolFx = Economy.toolEffects(this._tool);
  this.potato.brush = this._toolFx.brush;
  this.potato.wasteThreshold = this._toolFx.wasteDepth;

  if (this._3d) {
    render3d.varyPotato(seed);
    render3d.resetSkin(golden, vt.colors);
    render3d.positionPotato(this.cx, this.cy, this.potato.R);
    render3d.setTool(this._tool);
  }
};

// 切换工具（已解锁才生效）
PlayScene.prototype.setTool = function (id) {
  if (!Economy.toolUnlocked(id)) return false;
  this._tool = id;
  this._toolFx = Economy.toolEffects(id);
  if (this.potato) {
    this.potato.brush = this._toolFx.brush;
    this.potato.wasteThreshold = this._toolFx.wasteDepth;
  }
  if (this._3d) render3d.setTool(id);
  Economy.setLastTool(id);
  return true;
};

PlayScene.prototype.onDown = function (p) {
  if (this.leaving) return;
  var st = this.state;

  if (st === 'tutorial') {
    if (UI.hit(this.tutorialBtn, p.x, p.y)) this.pressedAction = 'tutorialStart';
    return;
  }
  if (st === 'paused') {
    if (UI.hit(this.pauseResumeBtn, p.x, p.y)) this.pressedAction = 'resume';
    else if (UI.hit(this.pauseRestartBtn, p.x, p.y)) this.pressedAction = 'restart';
    else if (UI.hit(this.pauseHomeBtn, p.x, p.y)) this.pressedAction = 'home';
    if (this.pressedAction) Sound.tap();
    return;
  }
  if (st === 'result') {
    if (Ads.canShowRewarded() && UI.hit(this.resultDoubleBtn, p.x, p.y)) this.pressedAction = 'double';
    else if (UI.hit(this.resultNextBtn, p.x, p.y)) this.pressedAction = 'next';
    else if (UI.hit(this.resultShareBtn, p.x, p.y)) this.pressedAction = 'shareReport';
    else if (UI.hit(this.resultHomeBtn, p.x, p.y)) this.pressedAction = 'home';
    if (this.pressedAction) Sound.tap();
    return;
  }
  if (st === 'fail') {
    if (Ads.canShowRewarded() && UI.hit(this.failReviveBtn, p.x, p.y)) this.pressedAction = 'revive';
    else if (UI.hit(this.failRestartBtn, p.x, p.y)) this.pressedAction = 'restart';
    else if (UI.hit(this.failHomeBtn, p.x, p.y)) this.pressedAction = 'home';
    if (this.pressedAction) Sound.tap();
    return;
  }
  if (st !== 'play') return;

  // 3D 工具按钮：未解锁的点一下只提示解锁条件
  if (this._3d) {
    for (var ti = 0; ti < this.toolBtns.length; ti++) {
      var tb = this.toolBtns[ti];
      if (UI.hit(tb, p.x, p.y)) {
        if (Economy.toolUnlocked(tb.id)) {
          if (this.setTool(tb.id)) Sound.tap();
        } else {
          var u = Economy.toolUnlockInfo(tb.id);
          this.main.notify('解锁条件：' + u.text + '（' + u.cur + '/' + u.need + '）');
          Sound.tap();
        }
        return;
      }
    }
  }

  if (UI.hit(this.pauseBtn, p.x, p.y)) { this.pressedAction = 'pause'; Sound.tap(); return; }
  if (this.canComplete() && UI.hit(this.completeBtn, p.x, p.y)) {
    this.pressedAction = 'complete';
    Sound.tap();
    return;
  }

  // 3D 模式：手指点到土豆上 → 削皮；没点到（黑色空白区）→ 旋转土豆
  if (this._3d) {
    if (render3d.hitTestPotato(p.x, p.y)) {
      this.dragging = true;
      this.rotating = false;
      this.potato.beginStroke(p.x, p.y);
      if (!this.timerStarted) { this.timerStarted = true; Platform.reportEvent('order_start_peel', { order: this.order.index }); }
      this.hintT = 99;
    } else {
      // 空白区滑动 → 旋转土豆 mesh
      this.dragging = false;
      this.rotating = true;
    }
    this.lastPoint = { x: p.x, y: p.y };
    return;
  }

  this.dragging = true;
  this.lastPoint = { x: p.x, y: p.y };
  this.potato.beginStroke(p.x, p.y);
  if (this._3d && render3d.decayWaste) render3d.decayWaste();
  if (!this.timerStarted) {
    this.timerStarted = true;
    Platform.reportEvent('order_start_peel', { order: this.order.index });
  }
  this.hintT = 99;
};

PlayScene.prototype.onMove = function (p) {
  if (this.state !== 'play') return;

  // 旋转模式：手指在土豆周围空白区滑动
  if (this.rotating && this.lastPoint) {
    var dxR = p.x - this.lastPoint.x;
    var dyR = p.y - this.lastPoint.y;
    render3d.rotatePotato(dxR, dyR);
    this.lastPoint = { x: p.x, y: p.y };
    return;
  }

  if (!this.dragging || !this.lastPoint) return;
  var dx = p.x - this.lastPoint.x;
  var dy = p.y - this.lastPoint.y;
  var res = this.potato.peelTo(p.x, p.y);
  if (this._3d) {
    render3d.peelTrail(this.lastPoint.x, this.lastPoint.y, p.x, p.y, this.potato.brush || 14, this.wastePasses());
  }
  if (res.removed > 0) {
    Sound.peel();
    if (this.peelHapticT <= 0) {
      Platform.haptic('light');
      this.peelHapticT = 0.11;
    }
    this.fx.peelBurst(p.x, p.y, dx, dy, this.currentGolden ? 2 : 2, this.currentGolden);
  }
  if (res.wasteAdded > 0) {
    this.wasteFlash = Math.min(0.5, this.wasteFlash + 0.16);
    if (this.wasteTextT <= 0) {
      this.fx.floatText(p.x, p.y - 26, '浪费!', T.red, 14);
      this.wasteTextT = 0.8;
    }
    Platform.haptic('medium');
  }
  this.lastPoint = { x: p.x, y: p.y };

  if (!this.targetNotified && this.getPeelProgress() >= this.potato.target) {
    this.targetNotified = true;
    Sound.star();
    Platform.haptic('medium');
    this.main.notify('削净达标，可以交差了');
  }
};

PlayScene.prototype.onUp = function (p) {
  if (this.leaving) return;
  var st = this.state;
  var a = this.pressedAction;
  this.pressedAction = null;

  if (st === 'tutorial') {
    if (a === 'tutorialStart' && UI.hit(this.tutorialBtn, p.x, p.y)) this.startTutorial();
    return;
  }
  if (st === 'paused') {
    if (a === 'resume' && UI.hit(this.pauseResumeBtn, p.x, p.y)) { this.state = 'play'; Sound.tap(); }
    else if (a === 'restart' && UI.hit(this.pauseRestartBtn, p.x, p.y)) this.restartOrder();
    else if (a === 'home' && UI.hit(this.pauseHomeBtn, p.x, p.y)) this.main.toMenu();
    return;
  }
  if (st === 'result') {
    if (a === 'double' && Ads.canShowRewarded() && UI.hit(this.resultDoubleBtn, p.x, p.y)) this.doubleResult();
    else if (a === 'next' && UI.hit(this.resultNextBtn, p.x, p.y)) this.leaveTo('next');
    else if (a === 'shareReport' && UI.hit(this.resultShareBtn, p.x, p.y)) this.shareReport();
    else if (a === 'home' && UI.hit(this.resultHomeBtn, p.x, p.y)) this.leaveTo('home');
    return;
  }
  if (st === 'fail') {
    if (a === 'revive' && Ads.canShowRewarded() && UI.hit(this.failReviveBtn, p.x, p.y)) this.revive();
    else if (a === 'restart' && UI.hit(this.failRestartBtn, p.x, p.y)) this.restartOrder();
    else if (a === 'home' && UI.hit(this.failHomeBtn, p.x, p.y)) this.main.toMenu();
    return;
  }
  if (st !== 'play') return;

  if (a === 'pause' && UI.hit(this.pauseBtn, p.x, p.y)) { this.openPause(); return; }
  if (a === 'complete' && UI.hit(this.completeBtn, p.x, p.y)) { this.finishPotato(); return; }
  if (this.dragging) {
    this.potato.endStroke();
    this.dragging = false;
  }
  if (this.rotating) {
    this.rotating = false;
  }
};

PlayScene.prototype.startTutorial = function () {
  this.tutorial = false;
  this.state = 'play';
  Economy.markTutorialDone();
  Sound.tap();
};

PlayScene.prototype.openPause = function () {
  if (this.state !== 'play') return;
  this.state = 'paused';
  this.dragging = false;
  this.pressedAction = null;
  this.overlayT = 0;
};

PlayScene.prototype.restartOrder = function () {
  if (this.leaving) return;
  this.leaving = true;
  this.main.startOrder();
};

// 3D 模式从真实 3D 纹理 alpha 读削净率（和用户看到的一致）
// 2D 模式用 Potato 自己的网格计数
PlayScene.prototype.getPeelProgress = function () {
  if (!this.potato) return 0;
  if (this._3d && render3d.getPeelRatio) return render3d.getPeelRatio();
  return this.potato.progress();
};

PlayScene.prototype.getWaste = function () {
  if (!this.potato) return 0;
  // 3D：用 UV 纹理空间的浪费统计（屏幕坐标网格会跟着土豆旋转误判"重复刮"）
  if (this._3d && render3d.getWaste) return render3d.getWaste();
  return this.potato.waste();
};

// 浪费遍数：把 2D 网格的深度阈值换算成"同一处来回刮几遍才记账"，
// 供 3D UV 统计用，保证两个模式判定手感一致
PlayScene.prototype.wastePasses = function () {
  if (!this.potato) return 3.9;
  var step = CONFIG.play.stampStep;
  var passes = (this.potato.wasteThreshold * step) / (2 * (this.potato.brush || 14));
  return Math.max(2, Math.min(8, passes));
};

PlayScene.prototype.canComplete = function () {
  return this.state === 'play' && this.potato && this.getPeelProgress() >= this.potato.target;
};

PlayScene.prototype.finishPotato = function () {
  if (!this.canComplete()) return;
  var waste = this.getWaste();
  var peel = this.getPeelProgress();
  var grade = Economy.gradeForWaste(waste);
  this.results.push({ waste: waste, peel: peel, grade: grade, golden: this.currentGolden });
  this.state = 'serving';
  this.serveT = 0;
  this.dragging = false;
  this.potato.endStroke();
  this.potato.completed = true;

  Sound.complete();
  Platform.haptic('heavy');
  this.fx.sparkle(this.cx, this.cy, 18, this.currentGolden ? '#FFE28A' : '#F2B84B', 60);
  this.fx.floatText(this.cx, this.cy - this.R * 0.4, grade.key + ' · ' + grade.name, grade.color, 24);
};

PlayScene.prototype.completeOrder = function () {
  this.summary = Economy.finishOrder(this.order, this.results);
  this.state = 'result';
  this.overlayT = 0;
  this.main.toast.life = 0;
  this.coinShown = 0;
  this.targetCoins = this.summary.coins;
  this.doubled = false;
  this.dragging = false;
  Sound.star();
  Platform.haptic('heavy');
  Platform.reportEvent('result_show', { order: this.order.index, grade: this.summary.grade.key });
};

PlayScene.prototype.doubleResult = function () {
  if (this.doubled || !this.summary || !Ads.canShowRewarded()) return;
  var self = this;
  this.main.rewarded('result_double', function () {
    Economy.addCoins(self.summary.coins);
    self.doubled = true;
    self.targetCoins = self.summary.coins * 2;
    Sound.coin();
    self.main.notify('结算金币翻倍 +' + self.summary.coins);
  });
};

PlayScene.prototype.shareReport = function () {
  if (!this.summary) return;
  var s = this.summary;
  var canvas = ShareCard.battleReport(s, this.results.length, this.order.count, this.order.index);
  var ok = Platform.shareCard('我砍出 ' + s.grade.key + ' 级战报，平均浪费仅 ' + (s.avgWaste * 100).toFixed(1) + '%，来比比！', canvas);
  if (!ok) this.main.notify('请点击右上角「···」分享给好友');
  Platform.reportEvent('share_report', { ok: ok ? 1 : 0, grade: s.grade.key });
};

PlayScene.prototype.leaveTo = function (where) {
  if (this.leaving) return;
  this.leaving = true;
  var main = this.main;
  if (this.potato) this.potato.dispose();
  main.maybeInterstitial(function () {
    if (where === 'next') main.startOrder();
    else main.toMenu();
  });
};

PlayScene.prototype.fail = function () {
  if (this.state !== 'play') return;
  this.state = 'fail';
  this.overlayT = 0;
  this.dragging = false;
  this.timerStarted = false;
  Sound.fail();
  Platform.haptic('heavy');
  Economy.failOrder(this.order);
};

PlayScene.prototype.revive = function () {
  if (!Ads.canShowRewarded()) return;
  if (this.revived) { this.main.notify('本单已经加过时了'); return; }
  var self = this;
  this.main.rewarded('fail_revive', function () {
    self.revived = true;
    self.timeLeft += 15;
    self.state = 'play';
    self.timerStarted = true;
    self.main.notify('加时 15 秒，继续削！');
  });
};

PlayScene.prototype.update = function (dt) {
  this.t += dt;
  if (this.potato) {
    if (this.potato.introT < 1) this.potato.introT = Math.min(1, this.potato.introT + dt * 3.4);
    if (this.state === 'serving') {
      this.potato.goneT = Math.min(1, this.potato.goneT + dt * 2.6);
    }
  }
  this.fx.update(dt);
  if (this.wasteFlash > 0) this.wasteFlash = Math.max(0, this.wasteFlash - dt * 1.6);
  if (this.peelHapticT > 0) this.peelHapticT -= dt;
  if (this.wasteTextT > 0) this.wasteTextT -= dt;
  if (this.hintT < 99) this.hintT += dt;

  if (this.state === 'play' && this.timerStarted) {
    this.timeLeft -= dt;
    if (this.timeLeft <= 0) {
      this.timeLeft = 0;
      this.fail();
    }
  }

  if (this.state === 'serving') {
    this.serveT += dt;
    if (this.serveT >= 0.62) {
      if (this.index + 1 < this.order.count) {
        this.index += 1;
        this.spawnPotato(this.index);
        this.state = 'play';
      } else {
        this.completeOrder();
      }
    }
  }

  if (this.state === 'result') {
    this.overlayT = Math.min(1, this.overlayT + dt * 4);
    var target = this.targetCoins || 0;
    this.coinShown += (target - this.coinShown) * Math.min(1, dt * 6);
    if (Math.abs(target - this.coinShown) < 0.6) this.coinShown = target;
  } else if (this.state === 'fail' || this.state === 'paused' || this.state === 'tutorial') {
    this.overlayT = Math.min(1, this.overlayT + dt * 5);
  }
};

PlayScene.prototype.render = function (ctx) {
  // 3D 模式：跳过 drawBackground / drawBoard（让 3D 层背景透出来），
  // UI canvas 默认透明，只有 HUD/按钮/FX 是不透明的 → 直接看见 3D 土豆
  if (this._3d) {
    ctx.clearRect(0, 0, this.W, this.H);
    // 轻微的顶光装饰（不遮挡 3D 主体）
    var lg = ctx.createRadialGradient(this.cx, this.safeTop + 20, 4, this.cx, this.cy, this.R * 2);
    lg.addColorStop(0, 'rgba(255,248,220,0.18)');
    lg.addColorStop(1, 'rgba(255,248,220,0)');
    ctx.fillStyle = lg;
    ctx.fillRect(0, 0, this.W, this.H);
  } else {
    this.drawBackground(ctx);
    this.drawBoard(ctx);
    if (this.potato) this.potato.render(ctx, this.t);
  }

  this.fx.render(ctx);
  this.drawHUD(ctx);
  this.drawProgress(ctx);
  this.drawHint(ctx);
  this.drawCompleteButton(ctx);

  // 工具选择 UI（3D 模式才显示）
  if (this._3d) this.drawToolBar(ctx);

  if (this.state === 'tutorial') this.drawTutorial(ctx);
  else if (this.state === 'paused') this.drawPause(ctx);
  else if (this.state === 'fail') this.drawFail(ctx);
  else if (this.state === 'result') this.drawResult(ctx);

  if (this.wasteFlash > 0) {
    ctx.fillStyle = 'rgba(217,105,79,' + (this.wasteFlash * 0.16) + ')';
    ctx.fillRect(0, 0, this.W, this.H);
  }

  // 3D 模式：手指位置画工具光标 overlay（削皮时显示）
  if (this._3d && this.dragging && this.lastPoint && this.state === 'play') {
    this.drawToolCursor(ctx);
  }
};

PlayScene.prototype.drawBackground = function (ctx) {
  var W = this.W;
  var H = this.H;
  var wallH = H * 0.66;

  var bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#F8E9C8');
  bg.addColorStop(0.6, '#EFDAB2');
  bg.addColorStop(1, '#D8B983');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  ctx.save();
  ctx.globalAlpha = 0.42;
  ctx.strokeStyle = '#E0C69A';
  ctx.lineWidth = 1;
  var tile = Math.max(40, W / 9);
  for (var x = 0; x < W; x += tile) {
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, wallH); ctx.stroke();
  }
  for (var y = 0; y < wallH; y += tile) {
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke();
  }
  ctx.restore();

  // 顶灯光锥
  var lg = ctx.createRadialGradient(this.cx, this.safeTop + 20, 8, this.cx, this.cy, this.R * 2.4);
  lg.addColorStop(0, 'rgba(255,248,220,0.6)');
  lg.addColorStop(1, 'rgba(255,248,220,0)');
  ctx.fillStyle = lg;
  ctx.fillRect(0, 0, W, H);

  // 台面
  var cg = ctx.createLinearGradient(0, wallH, 0, H);
  cg.addColorStop(0, '#C99159');
  cg.addColorStop(0.1, '#B57C46');
  cg.addColorStop(1, '#8A5629');
  ctx.fillStyle = cg;
  ctx.fillRect(0, wallH, W, H - wallH);
  ctx.fillStyle = 'rgba(255,236,200,0.28)';
  ctx.fillRect(0, wallH, W, 2);

  // 木纹
  ctx.save();
  ctx.globalAlpha = 0.12;
  ctx.strokeStyle = '#5E3A18';
  ctx.lineWidth = 1.2;
  for (var i = 0; i < 6; i++) {
    var yy = wallH + 30 + i * 40;
    ctx.beginPath();
    ctx.moveTo(0, yy);
    ctx.bezierCurveTo(W * 0.3, yy - 5, W * 0.65, yy + 6, W, yy - 2);
    ctx.stroke();
  }
  ctx.restore();

  // 墙上的配额牌
  var sx = W - 92;
  var sy = this.safeTop + 78;
  ctx.save();
  ctx.globalAlpha = 0.6;
  UI.fillRR(ctx, sx, sy, 74, 50, 8, '#F6E3BC');
  UI.strokeRR(ctx, sx, sy, 74, 50, 8, 'rgba(126,90,56,0.45)', 1.4);
  UI.text(ctx, '今日配额', sx + 37, sy + 15, 8, T.inkSoft, 'center', 700);
  UI.text(ctx, this.order.count + ' 颗', sx + 37, sy + 32, 14, T.ink, 'center', 900);
  ctx.restore();

  // 小桶
  var bx = W - 52;
  var by = this.boardY + this.R * 0.32;
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(bx - 20, by - 20);
  ctx.lineTo(bx + 20, by - 20);
  ctx.lineTo(bx + 15, by + 22);
  ctx.lineTo(bx - 15, by + 22);
  ctx.closePath();
  ctx.fillStyle = 'rgba(120,78,34,0.75)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(70,40,15,0.4)';
  ctx.lineWidth = 1.4;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(bx, by - 20, 20, Math.PI, Math.PI * 2);
  ctx.strokeStyle = 'rgba(70,40,15,0.35)';
  ctx.stroke();
  for (var k = 0; k < this.results.length; k++) {
    ctx.beginPath();
    ctx.ellipse ? ctx.ellipse(bx - 8 + (k % 3) * 8, by - 18 + (k % 2) * 4, 7, 5, 0.2, 0, Math.PI * 2) :
      ctx.arc(bx - 8 + (k % 3) * 8, by - 18, 5, 0, Math.PI * 2);
    ctx.fillStyle = '#F8E6B4';
    ctx.fill();
  }
  UI.text(ctx, '已入桶 ' + this.results.length, bx, by + 34, 8.5, 'rgba(255,244,214,0.85)', 'center', 700);
  ctx.restore();
};

PlayScene.prototype.drawBoard = function (ctx) {
  var cx = this.cx;
  var by = this.boardY;
  var rx = this.R * 1.48;
  var ry = this.R * 0.48;

  ctx.save();
  ctx.beginPath();
  ctx.ellipse ? ctx.ellipse(cx, by + 8, rx * 1.02, ry * 0.95, 0, 0, Math.PI * 2) :
    ctx.arc(cx, by + 8, rx * 0.7, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(60,34,12,0.22)';
  ctx.fill();

  ctx.beginPath();
  ctx.ellipse ? ctx.ellipse(cx, by, rx, ry, 0, 0, Math.PI * 2) : ctx.arc(cx, by, rx * 0.7, 0, Math.PI * 2);
  var g = ctx.createLinearGradient(cx - rx, by - ry, cx + rx, by + ry);
  g.addColorStop(0, '#D6A067');
  g.addColorStop(0.5, '#C08A50');
  g.addColorStop(1, '#9A6738');
  ctx.fillStyle = g;
  ctx.fill();
  ctx.strokeStyle = 'rgba(90,52,20,0.35)';
  ctx.lineWidth = 2;
  ctx.stroke();

  // 年轮
  ctx.save();
  ctx.globalAlpha = 0.18;
  ctx.strokeStyle = '#6E4520';
  ctx.lineWidth = 1;
  for (var i = 1; i <= 3; i++) {
    ctx.beginPath();
    ctx.ellipse ? ctx.ellipse(cx, by, rx * (0.25 + i * 0.18), ry * (0.25 + i * 0.18), 0, 0, Math.PI * 2) :
      ctx.arc(cx, by, rx * 0.4, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();
  ctx.restore();
};

PlayScene.prototype.drawHUD = function (ctx) {
  var W = this.W;
  var st = this.safeTop;

  // 暂停
  UI.button(ctx, UI.makeButton({
    x: this.pauseBtn.x, y: this.pauseBtn.y, w: 42, h: 42, kind: 'icon', radius: 13,
    icon: 'pause', iconSize: 17
  }));

  // 订单
  var ow = 136;
  var ox = (W - ow) / 2;
  UI.pill(ctx, ox, st + 12, ow, 38, 'rgba(255,248,232,0.94)', 'rgba(150,103,52,0.28)');
  UI.text(ctx, '第 ' + this.order.index + ' 单 · ' + (this.index + 1) + '/' + this.order.count, ox + ow / 2, st + 31, 13, T.ink, 'center', 800);

  // 计时
  var tw = 88;
  var tx = W - 16 - tw;
  var low = this.timeLeft <= 15;
  UI.pill(ctx, tx, st + 12, tw, 38, low ? 'rgba(217,105,79,0.16)' : 'rgba(255,248,232,0.94)', low ? 'rgba(217,105,79,0.55)' : 'rgba(150,103,52,0.28)');
  UI.drawIcon(ctx, 'clock', tx + 18, st + 31, 15, low ? T.red : T.inkSoft);
  UI.text(ctx, fmtTime(this.timeLeft), tx + tw - 12, st + 31, 15, low ? T.red : T.ink, 'right', 800);

  // 金土豆
  if (this.currentGolden) {
    var gw = 146;
    var gx = (W - gw) / 2;
    var gy = st + 58;
    UI.pill(ctx, gx, gy, gw, 24, 'rgba(242,184,75,0.9)');
    UI.text(ctx, '金土豆 · 需削净 95%', gx + gw / 2, gy + 12, 10, '#5E3A12', 'center', 800);
  } else if (this.currentVariety && this.currentVariety.id !== 'common') {
    // 稀有品种提示
    var vw = 110;
    var vx = (W - vw) / 2;
    var vy = st + 58;
    UI.pill(ctx, vx, vy, vw, 24, 'rgba(156,134,201,0.85)');
    UI.text(ctx, '发现 ' + this.currentVariety.name, vx + vw / 2, vy + 12, 10, '#FFFFFF', 'center', 800);
  }
};

PlayScene.prototype.drawProgress = function (ctx) {
  var x = this.progressX;
  var y = this.progressY;
  var w = this.progressW;
  var h = this.progressH;
  var p = this.getPeelProgress();
  var target = this.currentTarget || this.order.target;
  var waste = this.getWaste();
  var done = p >= target;

  // 卡片：实底 + 描边，和奶油背景拉开层次
  // iOS 上 ctx.shadowBlur 极慢（每帧整卡高斯模糊），用偏移色块假阴影代替
  UI.fillRR(ctx, x, y + 4, w, h, 18, 'rgba(120,80,40,0.13)');
  UI.fillRR(ctx, x, y, w, h, 18, '#FFFBF0');
  var wastePct0 = waste * 100;
  var borderColor = wastePct0 > 25 ? 'rgba(200,72,58,0.6)'
    : (done ? 'rgba(86,150,74,0.75)' : 'rgba(160,116,64,0.35)');
  UI.strokeRR(ctx, x, y, w, h, 18, borderColor, 1.6);

  // ---- 左：削净（主指标，字号最大） ----
  UI.text(ctx, '削净', x + 18, y + 21, 11, '#7B5228', 'left', 800);
  var pct = Math.round(p * 100);
  var big = pct + '%';
  UI.text(ctx, big, x + 18, y + 53, 32, done ? '#356B2B' : '#4E2C0E', 'left', 900);
  var bigW = UI.measure(ctx, big, 32, 900);

  // 目标徽标（和主数字同高，一眼看清"差多少"）
  var chipTxt = done ? '已达标' : '目标 ' + Math.round(target * 100) + '%';
  var chipW = UI.measure(ctx, chipTxt, 10.5, 800) + 22;
  var chipX = x + 18 + bigW + 10;
  var chipY = y + 41;
  UI.pill(ctx, chipX, chipY, chipW, 24, done ? 'rgba(86,150,74,0.20)' : 'rgba(200,150,80,0.22)');
  UI.text(ctx, chipTxt, chipX + chipW / 2, chipY + 12, 10.5, done ? '#336A29' : '#6E4213', 'center', 800);

  // ---- 右：浪费（次要，超标才变红） ----
  var wastePct = waste * 100;
  var wColor = wastePct <= 8 ? '#4E8A3E' : (wastePct <= 25 ? '#C98A1E' : '#C8483A');
  var wWord = wastePct <= 8 ? '很干净' : (wastePct <= 25 ? '正常' : '浪费偏高');
  UI.text(ctx, '浪费', x + w - 18, y + 21, 11, '#7B5228', 'right', 800);
  UI.text(ctx, wastePct.toFixed(1) + '%', x + w - 18, y + 49, 20, wColor, 'right', 900);
  UI.text(ctx, wWord, x + w - 18, y + 66, 9.5, wColor, 'right', 700);

  // ---- 进度条：加粗、带目标刻度 ----
  var barX = x + 18;
  var barW = w - 36;
  var barY = y + h - 26;
  var barH = 12;
  UI.fillRR(ctx, barX, barY, barW, barH, barH / 2, 'rgba(126,90,56,0.18)');
  var fillW = Math.max(0, barW * Math.min(1, p));
  if (fillW > 0) {
    var g = ctx.createLinearGradient(barX, 0, barX + barW, 0);
    if (done) { g.addColorStop(0, '#7FC06A'); g.addColorStop(1, '#3F7A34'); }
    else { g.addColorStop(0, '#F6C063'); g.addColorStop(1, '#E8833A'); }
    UI.fillRR(ctx, barX, barY, Math.max(barH, fillW), barH, barH / 2, g);
  }
  // 目标刻度线：贯穿轨道上下，指示"削到这里就达标"
  var tx = barX + barW * Math.min(1, target);
  ctx.fillStyle = 'rgba(90,52,18,0.9)';
  ctx.fillRect(tx - 1.2, barY - 5, 2.4, barH + 10);
  ctx.beginPath();
  ctx.moveTo(tx - 4.5, barY - 6);
  ctx.lineTo(tx + 4.5, barY - 6);
  ctx.lineTo(tx, barY - 1);
  ctx.closePath();
  ctx.fill();
};

PlayScene.prototype.drawHint = function (ctx) {
  var W = this.W;
  var y = this.progressY - 40;
  if (this.hintT > 4.2 && this.timerStarted) return;
  if (this.canComplete()) return;
  var text = this.timerStarted ? '别反复刮同一处，浪费会拉低评级' : '按住土豆，来回滑动开始削皮';
  var w = UI.measure(ctx, text, 11, 700) + 44;
  var x = (W - w) / 2;
  ctx.save();
  ctx.globalAlpha = this.timerStarted ? Math.max(0, 1 - (this.hintT - 2.4) / 1.8) : 0.9;
  UI.pill(ctx, x, y, w, 30, 'rgba(255,248,232,0.72)');
  UI.drawIcon(ctx, 'hand', x + 18, y + 15, 14, T.inkSoft);
  UI.text(ctx, text, x + 30, y + 15, 11, T.inkSoft, 'left', 700);
  ctx.restore();
};

PlayScene.prototype.drawCompleteButton = function (ctx) {
  if (!this.canComplete()) return;
  var b = UI.makeButton({
    x: this.completeBtn.x, y: this.completeBtn.y, w: this.completeBtn.w, h: this.completeBtn.h,
    radius: 16, label: '完成这颗', kind: 'primary', size: 18
  });
  b.pressed = this.pressedAction === 'complete';
  var pulse = 1 + Math.sin(this.t * 4) * 0.015;
  ctx.save();
  ctx.translate(b.x + b.w / 2, b.y + b.h / 2);
  ctx.scale(pulse, pulse);
  ctx.translate(-(b.x + b.w / 2), -(b.y + b.h / 2));
  UI.button(ctx, b);
  ctx.restore();
};

// 手指位置的工具光标 overlay — 让用户知道"现在用什么在削"
// 跨设备一致（纯 2D Canvas，不依赖 Three.js），所有机型都流畅
PlayScene.prototype.drawToolCursor = function (ctx) {
  var p = this.lastPoint;
  var cx = p.x;
  var cy = p.y + 6;  // 刀具稍在手指上方（触屏手指会挡一点）
  var tool = this._tool;

  ctx.save();
  // iOS 上 shadowBlur 极慢，悬浮感用底部色块阴影代替（不进裁剪变换，跟随手指）

  // 统一：刀具朝 -45°（左下 → 右上），模拟拿刀斜削的手感
  ctx.translate(cx, cy);
  ctx.rotate(-Math.PI / 4);

  if (tool === 'knife') {
    // 削皮刀：三角刀刃 + 刀柄
    // 刀刃（银灰渐变三角）
    var g = ctx.createLinearGradient(-18, -2, 18, -10);
    g.addColorStop(0, '#D8D8D8');
    g.addColorStop(0.5, '#F5F5F5');
    g.addColorStop(1, '#9A9A9A');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(-16, -2);   // 刀柄端
    ctx.lineTo(20, -6);    // 刀尖
    ctx.lineTo(18, 6);     // 下刃
    ctx.lineTo(-16, 2);    // 刀柄下
    ctx.closePath();
    ctx.fill();
    // 刀刃高光（一条白线强调锋利）
    ctx.strokeStyle = 'rgba(255,255,255,0.75)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(-12, -2);
    ctx.lineTo(18, -5);
    ctx.stroke();
    // 刀柄（木色小椭圆）
    ctx.fillStyle = '#6B4226';
    ctx.beginPath();
    ctx.ellipse(-22, 0, 7, 4, 0, 0, Math.PI * 2);
    ctx.fill();

  } else if (tool === 'fork') {
    // 叉子：三根细齿 + 横档 + 刀柄
    // 三根齿（平行细矩形，银灰）
    ctx.fillStyle = '#C8C8C8';
    for (var t = 0; t < 3; t++) {
      var tx = -12 + t * 6;
      ctx.fillRect(tx, -4, 2, 14);
    }
    // 横档
    ctx.fillRect(-13, 9, 15, 3);
    // 刀柄
    ctx.fillStyle = '#6B4226';
    ctx.fillRect(-1, 8, 16, 6);

  } else if (tool === 'grater') {
    // 刨丝器：波浪金属板 + 底部细丝
    // 波浪金属板（银灰）
    var gg = ctx.createLinearGradient(-18, -8, 18, 0);
    gg.addColorStop(0, '#D0D0D0');
    gg.addColorStop(1, '#7A7A7A');
    ctx.fillStyle = gg;
    ctx.beginPath();
    ctx.moveTo(-18, 0);
    for (var w = 0; w <= 6; w++) {
      var wx = -18 + w * 6;
      ctx.lineTo(wx, -4 - Math.sin(w * 1.3) * 2);
    }
    ctx.lineTo(18, 4);
    ctx.lineTo(-18, 6);
    ctx.closePath();
    ctx.fill();
    // 板上密密麻麻的齿孔（小点）
    ctx.fillStyle = '#3A3A3A';
    for (var d = 0; d < 14; d++) {
      ctx.beginPath();
      ctx.arc(-16 + d * 2.4, -1 + Math.sin(d * 1.1) * 1.2, 0.7, 0, Math.PI * 2);
      ctx.fill();
    }
    // 底部刨出来的细丝（几根散碎短线）
    ctx.strokeStyle = 'rgba(160,120,70,0.7)';
    ctx.lineWidth = 1;
    for (var f = 0; f < 6; f++) {
      ctx.beginPath();
      ctx.moveTo(-14 + f * 5, 6);
      ctx.lineTo(-14 + f * 5 + (Math.random() - 0.5) * 3, 14 + Math.random() * 4);
      ctx.stroke();
    }

  } else {
    // 钢丝球：一团交叉乱线
    ctx.strokeStyle = '#A0A0A0';
    ctx.lineWidth = 1.2;
    for (var s = 0; s < 14; s++) {
      var sa = s * 0.7 + 0.3;
      ctx.beginPath();
      ctx.moveTo(-14, Math.sin(sa) * 10);
      ctx.quadraticCurveTo(0 + Math.cos(sa) * 6, Math.sin(sa) * 8, 14, Math.sin(sa + 0.5) * 10);
      ctx.stroke();
    }
    // 高光
    ctx.strokeStyle = 'rgba(255,255,255,0.5)';
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.arc(-3, -2, 5, 0, Math.PI * 2);
    ctx.stroke();
  }

  ctx.restore();
};

PlayScene.prototype.drawToolBar = function (ctx) {
  var tools = this.toolBtns;
  for (var i = 0; i < tools.length; i++) {
    var b = tools[i];
    var locked = !Economy.toolUnlocked(b.id);
    var selected = !locked && this._tool === b.id;
    var cx = b.x + b.w / 2;
    // 选中微微上浮
    var by = b.y - (selected ? 3 : 0);
    var cy = by + b.h / 2;
    var fg = selected ? '#7A3F12' : (locked ? 'rgba(122,82,54,0.55)' : '#8B5A2B');

    // 底板：选中=暖黄+橙描边；可用=米白+浅棕描边；锁定=灰米+虚线感
    // 假阴影代替 shadowBlur（iOS 上极慢）
    UI.fillRR(ctx, b.x, by + (selected ? 4 : 2), b.w, b.h, 15,
      selected ? 'rgba(200,120,40,0.30)' : 'rgba(120,80,40,0.12)');
    UI.fillRR(ctx, b.x, by, b.w, b.h, 15, selected ? '#FFE6B0' : (locked ? '#E8DCC6' : '#FFF7E6'));
    UI.strokeRR(ctx, b.x, by, b.w, b.h, 15,
      selected ? '#E8833A' : (locked ? 'rgba(160,116,64,0.22)' : 'rgba(160,116,64,0.45)'),
      selected ? 2.6 : 1.4);

    // 图标
    ctx.save();
    if (locked) ctx.globalAlpha = 0.75;
    ctx.fillStyle = fg;
    if (b.id === 'knife') {
      ctx.save();
      ctx.translate(cx - 7, cy + 5);
      ctx.rotate(-0.5);
      ctx.beginPath();
      ctx.moveTo(0, 0); ctx.lineTo(21, -7); ctx.lineTo(21, 0); ctx.closePath();
      ctx.fill();
      ctx.restore();
      UI.fillRR(ctx, cx + 8, cy, 11, 4.5, 2, fg);
    } else if (b.id === 'fork') {
      ctx.save();
      ctx.translate(cx, cy - 10);
      ctx.strokeStyle = fg;
      ctx.lineCap = 'round';
      ctx.lineWidth = 2.4;
      ctx.beginPath(); ctx.moveTo(-9, 0); ctx.lineTo(-9, 16); ctx.moveTo(-3, 0); ctx.lineTo(-3, 16); ctx.moveTo(3, 0); ctx.lineTo(3, 16); ctx.moveTo(9, 0); ctx.lineTo(9, 16); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(-12, 16); ctx.lineTo(12, 16); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, 16); ctx.lineTo(0, 26); ctx.stroke();
      ctx.restore();
    } else if (b.id === 'grater') {
      ctx.strokeStyle = fg;
      ctx.lineWidth = 2.4;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(cx - 14, cy + 8);
      for (var g = 0; g < 6; g++) {
        ctx.lineTo(cx - 14 + g * 4.8, cy + 8 + Math.sin(g * 1.2) * -10);
      }
      ctx.lineTo(cx + 14, cy + 8);
      ctx.stroke();
      ctx.beginPath();
      for (var f = 0; f < 5; f++) {
        var fx2 = cx - 12 + f * 6;
        ctx.moveTo(fx2, cy + 9);
        ctx.lineTo(fx2 + 1, cy + 17);
      }
      ctx.stroke();
    } else if (b.id === 'steel') {
      ctx.strokeStyle = fg;
      ctx.lineWidth = 2.2;
      for (var sc = 0; sc < 3; sc++) {
        ctx.beginPath();
        ctx.arc(cx, cy + 1, 6 + sc * 4.2, sc * 1.1, sc * 1.1 + Math.PI * 1.45);
        ctx.stroke();
      }
    }
    ctx.restore();

    // 锁定角标：实心小圆 + 白色锁
    if (locked) {
      var lx = b.x + b.w - 9;
      var ly = by + 9;
      ctx.beginPath();
      ctx.arc(lx, ly, 8, 0, Math.PI * 2);
      ctx.fillStyle = '#B9A183';
      ctx.fill();
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(lx, ly - 1.5, 2.6, Math.PI, 0);
      ctx.stroke();
      UI.fillRR(ctx, lx - 3.6, ly - 1, 7.2, 5.6, 1.6, '#FFFFFF');
    }

    // 等级角标（已解锁且 >1 级）
    if (!locked) {
      var lv = Economy.toolLevel(b.id);
      if (lv > 1) {
        var bx = b.x + b.w - 6;
        var by2 = by + b.h - 6;
        ctx.beginPath();
        ctx.arc(bx, by2, 8.5, 0, Math.PI * 2);
        ctx.fillStyle = selected ? '#E8833A' : '#C9A05A';
        ctx.fill();
        UI.text(ctx, 'L' + lv, bx, by2, 8.5, '#FFFDF6', 'center', 900);
      }
    }

    // 名称
    UI.text(ctx, b.label, cx, by + b.h + 14, 11,
      selected ? '#5C2C0C' : (locked ? '#8B7355' : '#7A5236'), 'center', selected ? 900 : 700);
  }
};

PlayScene.prototype.drawTutorial = function (ctx) {
  var c = this.tutorialCard;
  var k = easeOutBack(this.overlayT);
  UI.dim(ctx, this.W, this.H, 0.62);
  ctx.save();
  ctx.translate(c.x + c.w / 2, c.y + c.h / 2);
  ctx.scale(0.9 + 0.1 * k, 0.9 + 0.1 * k);
  ctx.translate(-(c.x + c.w / 2), -(c.y + c.h / 2));
  UI.shadow(ctx, 'rgba(0,0,0,0.35)', 24, 0, 10);
  UI.fillRR(ctx, c.x, c.y, c.w, c.h, 22, '#FFF8E8');
  UI.clearShadow(ctx);

  UI.text(ctx, '削土豆，先学三招', c.x + c.w / 2, c.y + 34, 20, T.ink, 'center', 900);

  // 手势图示
  var gx = c.x + c.w / 2;
  var gy = c.y + 90;
  ctx.beginPath();
  ctx.ellipse ? ctx.ellipse(gx, gy, 54, 34, 0, 0, Math.PI * 2) : ctx.arc(gx, gy, 42, 0, Math.PI * 2);
  ctx.fillStyle = '#B0743E';
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse ? ctx.ellipse(gx - 12, gy + 6, 22, 14, 0, 0, Math.PI * 2) : ctx.arc(gx - 12, gy + 6, 18, 0, Math.PI * 2);
  ctx.fillStyle = '#F8E6B4';
  ctx.fill();
  var slide = Math.sin(this.t * 3) * 26;
  UI.drawIcon(ctx, 'hand', gx + slide, gy - 38, 28, '#B98556');
  ctx.beginPath();
  ctx.moveTo(gx - 38, gy - 32);
  ctx.lineTo(gx + 38, gy - 32);
  ctx.strokeStyle = 'rgba(126,90,56,0.3)';
  ctx.lineWidth = 2;
  ctx.setLineDash ? ctx.setLineDash([5, 5]) : null;
  ctx.stroke();
  if (ctx.setLineDash) ctx.setLineDash([]);

  var lines = [
    '按住土豆，来回滑动削皮',
    '别反复刮同一处，果肉会浪费',
    '削净达到目标，点「完成这颗」'
  ];
  for (var i = 0; i < lines.length; i++) {
    var ly = c.y + 150 + i * 32;
    ctx.beginPath();
    ctx.arc(c.x + 32, ly, 10, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(111,168,94,0.18)';
    ctx.fill();
    UI.text(ctx, String(i + 1), c.x + 32, ly, 10, T.greenDark, 'center', 800);
    UI.text(ctx, lines[i], c.x + 50, ly, 12, T.ink, 'left', 700);
  }

  var b = UI.makeButton({
    x: this.tutorialBtn.x, y: this.tutorialBtn.y, w: this.tutorialBtn.w, h: this.tutorialBtn.h,
    radius: 15, label: '开始削皮', kind: 'primary', size: 16
  });
  b.pressed = this.pressedAction === 'tutorialStart';
  UI.button(ctx, b);
  UI.text(ctx, '第一次上岗不计时', c.x + c.w / 2, c.y + c.h - 10, 9, T.inkSoft, 'center', 600);
  ctx.restore();
};

PlayScene.prototype.drawPause = function (ctx) {
  var c = this.pauseCard;
  var k = easeOutBack(this.overlayT);
  UI.dim(ctx, this.W, this.H, 0.6);
  ctx.save();
  ctx.translate(c.x + c.w / 2, c.y + c.h / 2);
  ctx.scale(0.92 + 0.08 * k, 0.92 + 0.08 * k);
  ctx.translate(-(c.x + c.w / 2), -(c.y + c.h / 2));
  UI.shadow(ctx, 'rgba(0,0,0,0.35)', 24, 0, 10);
  UI.fillRR(ctx, c.x, c.y, c.w, c.h, 22, '#FFF8E8');
  UI.clearShadow(ctx);

  UI.text(ctx, '暂停', c.x + c.w / 2, c.y + 52, 24, T.ink, 'center', 900);
  UI.text(ctx, '军需处也需要喘口气', c.x + c.w / 2, c.y + 86, 11, T.inkSoft, 'center', 600);
  UI.text(ctx, '第 ' + this.order.index + ' 单 · ' + this.results.length + '/' + this.order.count + ' 颗已完成', c.x + c.w / 2, c.y + 110, 10, T.inkSoft, 'center', 600);

  var b1 = UI.makeButton({ x: this.pauseResumeBtn.x, y: this.pauseResumeBtn.y, w: this.pauseResumeBtn.w, h: this.pauseResumeBtn.h, radius: 15, label: '继续削', kind: 'primary', size: 16 });
  b1.pressed = this.pressedAction === 'resume';
  UI.button(ctx, b1);
  var b2 = UI.makeButton({ x: this.pauseRestartBtn.x, y: this.pauseRestartBtn.y, w: this.pauseRestartBtn.w, h: this.pauseRestartBtn.h, radius: 14, label: '重新开始本单', kind: 'secondary', size: 13 });
  b2.pressed = this.pressedAction === 'restart';
  UI.button(ctx, b2);
  var b3 = UI.makeButton({ x: this.pauseHomeBtn.x, y: this.pauseHomeBtn.y, w: this.pauseHomeBtn.w, h: this.pauseHomeBtn.h, radius: 12, label: '回大厅', kind: 'secondary', size: 12 });
  b3.pressed = this.pressedAction === 'home';
  UI.button(ctx, b3);
  ctx.restore();
};

PlayScene.prototype.drawFail = function (ctx) {
  var c = this.failCard;
  var k = easeOutBack(this.overlayT);
  UI.dim(ctx, this.W, this.H, 0.62);
  ctx.save();
  ctx.translate(c.x + c.w / 2, c.y + c.h / 2);
  ctx.scale(0.92 + 0.08 * k, 0.92 + 0.08 * k);
  ctx.translate(-(c.x + c.w / 2), -(c.y + c.h / 2));
  UI.shadow(ctx, 'rgba(0,0,0,0.4)', 24, 0, 10);
  UI.fillRR(ctx, c.x, c.y, c.w, c.h, 22, '#FFF8E8');
  UI.clearShadow(ctx);

  ctx.beginPath();
  ctx.arc(c.x + c.w / 2, c.y + 56, 28, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(217,105,79,0.14)';
  ctx.fill();
  UI.drawIcon(ctx, 'clock', c.x + c.w / 2, c.y + 56, 26, T.red);

  UI.text(ctx, '时间到！', c.x + c.w / 2, c.y + 102, 22, T.ink, 'center', 900);
  UI.text(ctx, '军需官盯着空桶，眉头皱了起来。', c.x + c.w / 2, c.y + 126, 10.5, T.inkSoft, 'center', 600);
  UI.text(ctx, '已完成 ' + this.results.length + '/' + this.order.count + ' 颗', c.x + c.w / 2, c.y + 145, 12, T.ink, 'center', 800);

  if (Ads.canShowRewarded()) {
    var b1 = UI.makeButton({
      x: this.failReviveBtn.x, y: this.failReviveBtn.y, w: this.failReviveBtn.w, h: this.failReviveBtn.h,
      radius: 14, label: this.revived ? '本单已加时' : '看视频 · 加时 15 秒',
      kind: this.revived ? 'secondary' : 'gold', size: 14, enabled: !this.revived
    });
    b1.pressed = this.pressedAction === 'revive';
    UI.button(ctx, b1);
  }
  var b2 = UI.makeButton({ x: this.failRestartBtn.x, y: this.failRestartBtn.y, w: this.failRestartBtn.w, h: this.failRestartBtn.h, radius: 14, label: '重新挑战', kind: 'primary', size: 14 });
  b2.pressed = this.pressedAction === 'restart';
  UI.button(ctx, b2);
  var b3 = UI.makeButton({ x: this.failHomeBtn.x, y: this.failHomeBtn.y, w: this.failHomeBtn.w, h: this.failHomeBtn.h, radius: 12, label: '回大厅', kind: 'secondary', size: 12 });
  b3.pressed = this.pressedAction === 'home';
  UI.button(ctx, b3);
  ctx.restore();
};

PlayScene.prototype.drawResult = function (ctx) {
  var c = this.resultCard;
  var k = easeOutBack(this.overlayT);
  var s = this.summary;
  if (!s) return;

  UI.dim(ctx, this.W, this.H, 0.66);
  ctx.save();
  ctx.translate(c.x + c.w / 2, c.y + c.h / 2);
  ctx.scale(0.92 + 0.08 * k, 0.92 + 0.08 * k);
  ctx.translate(-(c.x + c.w / 2), -(c.y + c.h / 2));
  UI.shadow(ctx, 'rgba(0,0,0,0.45)', 30, 0, 12);
  UI.fillRR(ctx, c.x, c.y, c.w, c.h, 24, '#FFF8E8');
  UI.clearShadow(ctx);

  UI.text(ctx, '军需处验收', c.x + c.w / 2, c.y + 24, 10, T.inkSoft, 'center', 700);
  UI.text(ctx, '本单完成', c.x + c.w / 2, c.y + 48, 21, T.ink, 'center', 900);

  // 评级
  var gx = c.x + c.w / 2;
  var gy = c.y + 100;
  ctx.save();
  ctx.translate(gx, gy);
  ctx.rotate(-0.1);
  ctx.beginPath();
  ctx.arc(0, 0, 34, 0, Math.PI * 2);
  ctx.fillStyle = s.grade.color;
  ctx.fill();
  ctx.beginPath();
  ctx.arc(0, 0, 27, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(255,255,255,0.55)';
  ctx.lineWidth = 2;
  ctx.stroke();
  UI.text(ctx, s.grade.key, 0, 1, 34, '#FFFDF4', 'center', 900);
  ctx.restore();
  UI.text(ctx, s.grade.name + ' · 平均浪费 ' + (s.avgWaste * 100).toFixed(1) + '%', gx, gy + 52, 12, T.ink, 'center', 800);
  if (s.perfectRun) {
    UI.pill(ctx, gx - 62, gy + 64, 124, 22, 'rgba(242,184,75,0.2)');
    UI.text(ctx, '完美手感 · 收益 +12%', gx, gy + 75, 9.5, T.goldDark, 'center', 800);
  }

  // 统计
  var rowY = c.y + 208;
  var rows = [
    { label: '完成土豆', value: this.results.length + ' / ' + this.order.count + ' 颗' },
    { label: 'S 评级', value: s.sCount + ' 颗' },
    { label: '木桶加成', value: '+' + Math.round((s.coinMul - 1) * 100) + '%' }
  ];
  for (var i = 0; i < rows.length; i++) {
    UI.text(ctx, rows[i].label, c.x + 26, rowY + i * 24, 11, T.inkSoft, 'left', 600);
    UI.text(ctx, rows[i].value, c.x + c.w - 26, rowY + i * 24, 11, T.ink, 'right', 800);
  }

  // 金币
  UI.text(ctx, '土豆币', c.x + c.w / 2 - 34, c.y + 284, 10, T.inkSoft, 'center', 600);
  UI.drawCoin(ctx, c.x + c.w / 2 - 34, c.y + 304, 10);
  UI.text(ctx, '+' + Math.round(this.coinShown), c.x + c.w / 2 + 14, c.y + 304, 22, T.goldDark, 'center', 900);

  if (Ads.canShowRewarded()) {
    var bDouble = UI.makeButton({
      x: this.resultDoubleBtn.x, y: this.resultDoubleBtn.y, w: this.resultDoubleBtn.w, h: this.resultDoubleBtn.h,
      radius: 13, label: this.doubled ? '已领取双倍' : '看视频 · 金币翻倍 +' + s.coins,
      kind: this.doubled ? 'secondary' : 'gold', size: 12, enabled: !this.doubled
    });
    bDouble.pressed = this.pressedAction === 'double';
    UI.button(ctx, bDouble);
  }

  var bNext = UI.makeButton({
    x: this.resultNextBtn.x, y: this.resultNextBtn.y, w: this.resultNextBtn.w, h: this.resultNextBtn.h,
    radius: 15, label: '下 一 单', kind: 'primary', size: 17
  });
  bNext.pressed = this.pressedAction === 'next';
  UI.button(ctx, bNext);

  var bHome = UI.makeButton({
    x: this.resultHomeBtn.x, y: this.resultHomeBtn.y, w: this.resultHomeBtn.w, h: this.resultHomeBtn.h,
    radius: 11, label: '回大厅', kind: 'secondary', size: 11.5
  });
  bHome.pressed = this.pressedAction === 'home';
  UI.button(ctx, bHome);

  var bShare = UI.makeButton({
    x: this.resultShareBtn.x, y: this.resultShareBtn.y, w: this.resultShareBtn.w, h: this.resultShareBtn.h,
    radius: 11, icon: 'share', iconSize: 15, label: '晒战报', kind: 'secondary', size: 11.5
  });
  bShare.pressed = this.pressedAction === 'shareReport';
  UI.button(ctx, bShare);
  ctx.restore();
};

PlayScene.prototype.onEscape = function () {
  if (this.state === 'play') this.openPause();
  else if (this.state === 'paused') this.state = 'play';
  else if (this.state === 'tutorial') this.startTutorial();
};

module.exports = PlayScene;
