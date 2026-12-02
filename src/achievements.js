/**
 * 成就系统：基于累计战绩的一次性里程碑，领奖给土豆币。
 * 数据来源：存档根级计数（ordersDone / potatoesPeeled / sGrades / goldenPeeled）。
 */
var Platform = require('./platform');
var Economy = require('./economy');

var LIST = [
  { id: 'first_order', name: '初出茅庐', icon: 'knife', desc: '完成第一张军需订单', stat: 'ordersDone', need: 1, reward: 20 },
  { id: 'orders_10', name: '军需老手', icon: 'shop', desc: '累计完成 10 张订单', stat: 'ordersDone', need: 10, reward: 50 },
  { id: 'orders_30', name: '削皮骨干', icon: 'bucket', desc: '累计完成 30 张订单', stat: 'ordersDone', need: 30, reward: 100 },
  { id: 'orders_100', name: '百单传说', icon: 'star', desc: '累计完成 100 张订单', stat: 'ordersDone', need: 100, reward: 300 },
  { id: 'potato_50', name: '手感火热', icon: 'machine', desc: '累计削皮 50 颗土豆', stat: 'potatoesPeeled', need: 50, reward: 60 },
  { id: 'potato_200', name: '土豆山丘', icon: 'gift', desc: '累计削皮 200 颗土豆', stat: 'potatoesPeeled', need: 200, reward: 150 },
  { id: 's_5', name: '完美主义', icon: 'star', desc: '拿到 5 次 S 评级', stat: 'sGrades', need: 5, reward: 80 },
  { id: 's_20', name: '评级收割机', icon: 'star', desc: '拿到 20 次 S 评级', stat: 'sGrades', need: 20, reward: 200 },
  { id: 'golden_3', name: '金光闪闪', icon: 'coin', desc: '削完 3 颗金土豆', stat: 'goldenPeeled', need: 3, reward: 100 },
  { id: 'golden_10', name: '淘金者', icon: 'coin', desc: '削完 10 颗金土豆', stat: 'goldenPeeled', need: 10, reward: 220 }
];

function statVal(stat) {
  return Economy.s[stat] || 0;
}

var Achievements = {
  defs: LIST,

  // 列表项：{ id, name, desc, icon, reward, cur, need, done, claimed, canClaim }
  list: function () {
    var claimed = (Economy.s.achievements && Economy.s.achievements.claimed) || {};
    var out = [];
    for (var i = 0; i < LIST.length; i++) {
      var d = LIST[i];
      var cur = Math.min(statVal(d.stat), d.need);
      var done = cur >= d.need;
      out.push({
        id: d.id,
        name: d.name,
        desc: d.desc,
        icon: d.icon,
        reward: d.reward,
        cur: cur,
        need: d.need,
        done: done,
        claimed: !!claimed[d.id],
        canClaim: done && !claimed[d.id]
      });
    }
    return out;
  },

  claimableCount: function () {
    var list = this.list();
    var n = 0;
    for (var i = 0; i < list.length; i++) if (list[i].canClaim) n++;
    return n;
  },

  claim: function (id) {
    var claimed = Economy.s.achievements && Economy.s.achievements.claimed;
    if (!claimed || claimed[id]) return { ok: false };
    for (var i = 0; i < LIST.length; i++) {
      var d = LIST[i];
      if (d.id !== id) continue;
      if (statVal(d.stat) < d.need) return { ok: false };
      claimed[id] = true;
      Economy.s.coins += d.reward;
      Economy.save();
      Platform.reportEvent('achievement_claim', { id: id, reward: d.reward });
      return { ok: true, reward: d.reward };
    }
    return { ok: false };
  }
};

module.exports = Achievements;
