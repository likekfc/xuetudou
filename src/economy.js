/**
 * 存档、成长、订单、每日、任务、离线收益。
 */
var CONFIG = require('./config');
var Storage = require('./storage');
var Platform = require('./platform');

function pad(n) { return n < 10 ? '0' + n : '' + n; }
function dateStr(d) {
  d = d || new Date();
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
}
function yesterdayStr() {
  var d = new Date();
  d.setDate(d.getDate() - 1);
  return dateStr(d);
}

var State = {
  s: null,

  init: function () {
    this.s = Storage.load();
    this.refresh();
    this.updateIdle();
    this.save();
    return this.s;
  },

  save: function () {
    if (this.s) Storage.save(this.s);
  },

  refresh: function () {
    var s = this.s;
    var today = dateStr();
    if (!s.quests || s.quests.date !== today) {
      s.quests = { date: today, progress: { orders: 0, potatoes: 0, sgrade: 0, waste: 0 }, claimed: {} };
    }
  },

  today: dateStr,

  // ---------- 升级 ----------
  upgradeDef: function (id) {
    for (var i = 0; i < CONFIG.upgrades.length; i++) {
      if (CONFIG.upgrades[i].id === id) return CONFIG.upgrades[i];
    }
    return null;
  },

  level: function (id) {
    return this.s.upgrades[id] || 0;
  },

  upgradeCost: function (id) {
    var d = this.upgradeDef(id);
    if (!d) return null;
    var lv = this.level(id);
    if (lv >= d.max) return null;
    return Math.round(d.baseCost * Math.pow(d.growth, lv - d.start));
  },

  buyUpgrade: function (id) {
    var cost = this.upgradeCost(id);
    if (cost === null) return { ok: false, reason: 'max' };
    if (this.s.coins < cost) return { ok: false, reason: 'coins', cost: cost };
    this.s.coins -= cost;
    this.s.upgrades[id] = this.level(id) + 1;
    this.save();
    Platform.reportEvent('upgrade_buy', { id: id, level: this.s.upgrades[id], cost: cost });
    return { ok: true, cost: cost, level: this.s.upgrades[id] };
  },

  effects: function () {
    var u = this.s.upgrades;
    return {
      knife: u.knife,
      gloves: u.gloves,
      bucket: u.bucket,
      machine: u.machine,
      hourglass: u.hourglass,
      brush: CONFIG.play.baseBrush + u.knife * CONFIG.play.brushPerKnife,
      wasteDepth: CONFIG.play.wasteDepthBase + u.gloves * CONFIG.play.wasteDepthPerGlove,
      coinMul: 1 + u.bucket * 0.12,
      idleRate: u.machine * CONFIG.idle.coinsPerMinutePerLevel,
      extraTime: u.hourglass * CONFIG.order.timePerHourglass
    };
  },

  effectText: function (id) {
    var lv = this.level(id);
    var e = this.effects();
    if (id === 'knife') {
      return '皮宽 ' + (CONFIG.play.baseBrush + lv * CONFIG.play.brushPerKnife).toFixed(1) +
        ' → ' + (lv >= 10 ? '已满级' : (CONFIG.play.baseBrush + (lv + 1) * CONFIG.play.brushPerKnife).toFixed(1));
    }
    if (id === 'gloves') {
      return '容错 ' + e.wasteDepth.toFixed(0) + ' → ' + (lv >= 8 ? '已满级' : (e.wasteDepth + CONFIG.play.wasteDepthPerGlove).toFixed(0));
    }
    if (id === 'bucket') {
      return '金币 +' + Math.round((e.coinMul - 1) * 100) + '% → +' +
        (lv >= 10 ? '已满级' : Math.round((e.coinMul - 1 + 0.12) * 100) + '%');
    }
    if (id === 'machine') {
      return '产出 ' + e.idleRate + ' 币/分 → ' + (lv >= 10 ? '已满级' : (e.idleRate + CONFIG.idle.coinsPerMinutePerLevel) + ' 币/分');
    }
    if (id === 'hourglass') {
      return '每单 +' + e.extraTime + 's → ' + (lv >= 5 ? '已满级' : '+' + (e.extraTime + CONFIG.order.timePerHourglass) + 's');
    }
    return '';
  },

  // ---------- 削皮工具（任务解锁 + 金币升级） ----------
  toolDef: function (id) {
    var list = CONFIG.tools;
    for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    return null;
  },

  toolStat: function (stat) {
    return this.s[stat] || 0;
  },

  toolUnlocked: function (id) {
    var d = this.toolDef(id);
    if (!d) return false;
    if (!d.unlock) return true;
    return this.toolStat(d.unlock.stat) >= d.unlock.need;
  },

  // 未解锁时的进度描述：{ text, cur, need, done }
  toolUnlockInfo: function (id) {
    var d = this.toolDef(id);
    if (!d || !d.unlock) return { text: '已拥有', cur: 0, need: 0, done: true };
    var cur = Math.min(this.toolStat(d.unlock.stat), d.unlock.need);
    return {
      text: d.unlock.text,
      cur: cur,
      need: d.unlock.need,
      done: cur >= d.unlock.need
    };
  },

  toolLevel: function (id) {
    return this.s.tools[id] || 1;
  },

  toolUpgradeCost: function (id) {
    var d = this.toolDef(id);
    if (!d || !this.toolUnlocked(id)) return null;
    var lv = this.toolLevel(id);
    if (lv >= CONFIG.tool.maxLevel) return null;
    return Math.round(d.costBase * Math.pow(d.costGrowth, lv - 1));
  },

  toolEffects: function (id) {
    var d = this.toolDef(id);
    if (!d) return { brushMul: 1, wasteMul: 1, brush: 0, wasteDepth: 0 };
    var lv = Math.max(1, this.toolLevel(id));
    var brushMul = d.brushMul * (1 + CONFIG.tool.brushPerLevel * (lv - 1));
    var wasteMul = d.wasteMul * Math.pow(1 - CONFIG.tool.wastePerLevel, lv - 1);
    if (wasteMul < CONFIG.tool.wasteFloor) wasteMul = CONFIG.tool.wasteFloor;
    var base = this.effects();
    return {
      brushMul: brushMul,
      wasteMul: wasteMul,
      // 实际笔宽（逻辑像素）与浪费阈值（越小越容易判浪费）
      brush: base.brush * brushMul,
      wasteDepth: Math.max(8, Math.round(base.wasteDepth / wasteMul))
    };
  },

  toolEffectText: function (id) {
    var d = this.toolDef(id);
    if (!d) return '';
    var lv = this.toolLevel(id);
    var e = this.toolEffects(id);
    var nextBrush = d.brushMul * (1 + CONFIG.tool.brushPerLevel * lv);
    var nw = d.wasteMul * Math.pow(1 - CONFIG.tool.wastePerLevel, lv);
    if (nw < CONFIG.tool.wasteFloor) nw = CONFIG.tool.wasteFloor;
    var right = lv >= CONFIG.tool.maxLevel
      ? '已满级'
      : '笔宽 +' + Math.round(nextBrush * 100) + '% · 浪费 ×' + nw.toFixed(2);
    return '笔宽 ×' + e.brushMul.toFixed(2) + ' · 浪费 ×' + e.wasteMul.toFixed(2) + ' → ' + right;
  },

  buyToolUpgrade: function (id) {
    if (!this.toolUnlocked(id)) return { ok: false, reason: 'locked' };
    var cost = this.toolUpgradeCost(id);
    if (cost === null) return { ok: false, reason: 'max' };
    if (this.s.coins < cost) return { ok: false, reason: 'coins', cost: cost };
    this.s.coins -= cost;
    this.s.tools[id] = this.toolLevel(id) + 1;
    this.save();
    Platform.reportEvent('tool_upgrade', { id: id, level: this.s.tools[id], cost: cost });
    return { ok: true, cost: cost, level: this.s.tools[id] };
  },

  // 工具栏 / 商店用：全部工具 + 解锁与升级状态
  toolList: function () {
    var out = [];
    for (var i = 0; i < CONFIG.tools.length; i++) {
      var d = CONFIG.tools[i];
      var unlocked = this.toolUnlocked(d.id);
      var lv = this.toolLevel(d.id);
      var cost = this.toolUpgradeCost(d.id);
      out.push({
        id: d.id,
        name: d.name,
        desc: d.desc,
        icon: d.icon,
        unlocked: unlocked,
        unlock: this.toolUnlockInfo(d.id),
        level: lv,
        maxLevel: CONFIG.tool.maxLevel,
        cost: cost,
        affordable: cost !== null && this.s.coins >= cost
      });
    }
    return out;
  },

  setLastTool: function (id) {
    this.s.lastTool = id;
    this.save();
  },

  // ---------- 土豆品种 / 图鉴 ----------
  varietyDef: function (id) {
    var list = CONFIG.potatoTypes;
    for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    return list[0];
  },

  // 按 weight 加权随机挑一个普通品种（金土豆由订单 goldenIndex 固定出，不走这里）
  pickVariety: function (seed) {
    var list = CONFIG.potatoTypes;
    var total = 0;
    var i;
    for (i = 0; i < list.length; i++) {
      if (!list[i].golden) total += list[i].weight || 0;
    }
    var s = (seed || 0) % 233280;
    s = (s * 9301 + 49297) % 233280;
    var r = (s / 233280) * total;
    for (i = 0; i < list.length; i++) {
      var d = list[i];
      if (d.golden) continue;
      r -= d.weight || 0;
      if (r <= 0) return d;
    }
    return list[0];
  },

  // 收录图鉴：首次看到记 1，之后累加出现次数
  discover: function (id) {
    if (!this.s.collection) this.s.collection = { found: {} };
    var found = this.s.collection.found;
    found[id] = (found[id] || 0) + 1;
    this.save();
  },

  collectionInfo: function () {
    var list = CONFIG.potatoTypes;
    var found = (this.s.collection && this.s.collection.found) || {};
    var out = [];
    var total = list.length;
    var got = 0;
    for (var i = 0; i < list.length; i++) {
      var d = list[i];
      var n = found[d.id] || 0;
      if (n > 0) got++;
      out.push({
        id: d.id,
        name: d.name,
        desc: d.desc,
        colors: d.colors,
        golden: !!d.golden,
        found: n > 0,
        count: n
      });
    }
    return { items: out, total: total, got: got };
  },

  // ---------- 订单 ----------
  nextOrder: function () {
    var s = this.s;
    var index = s.order;
    var count = Math.min(2 + Math.floor((index - 1) / 2), CONFIG.order.maxPotatoes);
    var target = Math.min(CONFIG.play.targetBase + (index - 1) * CONFIG.play.targetPerOrder, CONFIG.play.targetMax);
    var timeLimit = CONFIG.order.timeBase + count * CONFIG.order.timePerPotato + this.effects().extraTime;
    var goldenIndex = (index % CONFIG.order.goldenEvery === 0) ? count - 1 : -1;
    var baseCoins = CONFIG.order.baseCoins + index * CONFIG.order.coinsPerOrder + count * CONFIG.order.coinsPerPotato;
    return {
      index: index,
      count: count,
      target: target,
      timeLimit: timeLimit,
      goldenIndex: goldenIndex,
      baseCoins: baseCoins
    };
  },

  gradeForWaste: function (waste) {
    var list = CONFIG.grades;
    for (var i = 0; i < list.length; i++) {
      if (waste <= list[i].maxWaste) return list[i];
    }
    return list[list.length - 1];
  },

  finishOrder: function (order, potatoes) {
    var s = this.s;
    var totalWaste = 0;
    var sCount = 0;
    var goldenCount = 0;
    var allGood = true;
    var best = null;
    for (var i = 0; i < potatoes.length; i++) {
      var p = potatoes[i];
      totalWaste += p.waste;
      if (p.grade.key === 'S') sCount++;
      if (p.grade.key === 'C' || p.grade.key === 'B') allGood = false;
      if (p.golden) goldenCount++;
      if (!best || p.waste < best.waste) best = p;
    }
    var avgWaste = potatoes.length ? totalWaste / potatoes.length : 0;
    var grade = this.gradeForWaste(avgWaste);
    var perfectRun = allGood && potatoes.length > 0;
    var coins = Math.round(order.baseCoins * grade.mul * this.effects().coinMul * (perfectRun ? 1.12 : 1)) + goldenCount * 25;

    s.coins += coins;
    s.order += 1;
    s.ordersDone += 1;
    s.potatoesPeeled += potatoes.length;
    s.sGrades += sCount;
    s.goldenPeeled = (s.goldenPeeled || 0) + goldenCount;
    if (s.ordersDone > s.bestOrder) s.bestOrder = s.ordersDone;
    s.stats.totalPotatoes += potatoes.length;
    s.stats.totalWaste += avgWaste * potatoes.length;
    if (best) s.stats.totalPeel += best.peel;

    this.questAdd('orders', 1);
    this.questAdd('potatoes', potatoes.length);
    if (sCount > 0) this.questAdd('sgrade', sCount);
    if (best && best.waste < 0.015) this.questAdd('waste', 1);

    this.save();
    // 仅在用户同意隐私政策后上报好友榜成绩（微信朋友关系属于个人信息）
    if (s.settings && s.settings.privacy !== 'denied') Platform.setUserScore(s.ordersDone);
    Platform.reportEvent('order_complete', {
      order: order.index,
      count: potatoes.length,
      grade: grade.key,
      waste: Math.round(avgWaste * 1000) / 10,
      coins: coins,
      perfect: perfectRun
    });
    return {
      coins: coins,
      grade: grade,
      avgWaste: avgWaste,
      perfectRun: perfectRun,
      sCount: sCount,
      goldenCount: goldenCount,
      coinMul: this.effects().coinMul
    };
  },

  failOrder: function (order) {
    Platform.reportEvent('order_fail', { order: order.index });
  },

  // ---------- 每日 ----------
  dailyInfo: function () {
    var s = this.s;
    var today = dateStr();
    var claimedToday = s.daily.lastClaimDate === today;
    var nextStreak;
    if (claimedToday) nextStreak = s.daily.streak;
    else if (s.daily.lastClaimDate === yesterdayStr()) nextStreak = s.daily.streak + 1;
    else nextStreak = 1;
    var day = ((Math.max(1, nextStreak) - 1) % 7) + 1;
    return {
      claimedToday: claimedToday,
      nextStreak: nextStreak,
      day: claimedToday ? ((Math.max(1, s.daily.streak) - 1) % 7) + 1 : day,
      reward: CONFIG.dailyRewards[(claimedToday ? ((Math.max(1, s.daily.streak) - 1) % 7) : (day - 1))],
      doubleAvailable: !!s.daily.doubleAvailable,
      lastReward: s.daily.lastReward || 0
    };
  },

  claimDaily: function () {
    var info = this.dailyInfo();
    if (info.claimedToday) return { ok: false, reason: 'claimed' };
    var s = this.s;
    s.daily.lastClaimDate = dateStr();
    s.daily.streak = info.nextStreak;
    s.daily.doubleAvailable = true;
    s.daily.lastReward = info.reward;
    s.coins += info.reward;
    this.save();
    Platform.reportEvent('daily_claim', { day: info.day, reward: info.reward, streak: info.nextStreak });
    return { ok: true, day: info.day, reward: info.reward };
  },

  doubleDaily: function () {
    var s = this.s;
    if (!s.daily.doubleAvailable) return { ok: false };
    var reward = s.daily.lastReward || 0;
    s.coins += reward;
    s.daily.doubleAvailable = false;
    this.save();
    Platform.reportEvent('ad_reward', { placement: 'daily_double', coins: reward });
    return { ok: true, reward: reward };
  },

  // ---------- 任务 ----------
  questAdd: function (key, n) {
    this.refresh();
    var p = this.s.quests.progress;
    if (p[key] === undefined) p[key] = 0;
    p[key] += n;
  },

  questList: function () {
    this.refresh();
    var list = [];
    var prog = this.s.quests.progress;
    var claimed = this.s.quests.claimed;
    for (var i = 0; i < CONFIG.quests.length; i++) {
      var q = CONFIG.quests[i];
      var cur = Math.min(prog[q.id] || 0, q.target);
      list.push({
        id: q.id,
        text: q.text,
        target: q.target,
        progress: cur,
        reward: q.reward,
        claimed: !!claimed[q.id],
        canClaim: cur >= q.target && !claimed[q.id]
      });
    }
    return list;
  },

  claimQuest: function (id) {
    var list = this.questList();
    for (var i = 0; i < list.length; i++) {
      if (list[i].id === id && list[i].canClaim) {
        this.s.quests.claimed[id] = true;
        this.s.coins += list[i].reward;
        this.save();
        Platform.reportEvent('quest_claim', { id: id, reward: list[i].reward });
        return { ok: true, reward: list[i].reward };
      }
    }
    return { ok: false };
  },

  // ---------- 离线 ----------
  updateIdle: function () {
    var s = this.s;
    var rate = this.effects().idleRate;
    var now = Platform.now();
    var elapsedMin = Math.max(0, now - (s.idle.ts || now)) / 60000;
    if (rate > 0 && elapsedMin > 0) {
      var cap = rate * 60 * CONFIG.idle.maxOfflineHours;
      s.idle.pending = Math.min(cap, (s.idle.pending || 0) + rate * elapsedMin);
    }
    s.idle.ts = now;
  },

  idleInfo: function () {
    this.updateIdle();
    return {
      pending: Math.floor(this.s.idle.pending || 0),
      rate: this.effects().idleRate,
      max: Math.floor(this.effects().idleRate * 60 * CONFIG.idle.maxOfflineHours)
    };
  },

  collectIdle: function (doubled) {
    this.updateIdle();
    var base = Math.floor(this.s.idle.pending || 0);
    if (base < 1) return { ok: false, coins: 0 };
    var coins = doubled ? base * 2 : base;
    this.s.idle.pending = 0;
    this.s.coins += coins;
    this.save();
    Platform.reportEvent('idle_collect', { coins: coins, doubled: !!doubled });
    return { ok: true, coins: coins };
  },

  // ---------- 宝箱 ----------
  chestInfo: function () {
    var last = this.s.chest.lastClaim || 0;
    var remain = Math.max(0, CONFIG.chest.cooldownMs - (Platform.now() - last));
    return { ready: remain <= 0, remainMs: remain };
  },

  claimChest: function () {
    var info = this.chestInfo();
    if (!info.ready) return { ok: false };
    var span = CONFIG.chest.maxCoins - CONFIG.chest.minCoins;
    var coins = CONFIG.chest.minCoins + Math.round(Math.random() * span / 5) * 5;
    this.s.chest.lastClaim = Platform.now();
    this.s.coins += coins;
    this.save();
    Platform.reportEvent('ad_reward', { placement: 'free_chest', coins: coins });
    return { ok: true, coins: coins };
  },

  // ---------- 通用 ----------
  addCoins: function (n) {
    this.s.coins += n;
    this.save();
  },

  spend: function (n) {
    if (this.s.coins < n) return false;
    this.s.coins -= n;
    this.save();
    return true;
  },

  setSetting: function (key, value) {
    this.s.settings[key] = value;
    this.save();
  },

  markTutorialDone: function () {
    this.s.tutorialDone = true;
    this.save();
  },

  markInterstitial: function () {
    this.s.ad.lastInterstitial = Platform.now();
    this.save();
  },

  resetAll: function () {
    Storage.clear();
    this.s = Storage.defaults();
    this.save();
    return this.s;
  }
};

module.exports = State;
