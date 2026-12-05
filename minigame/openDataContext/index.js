/**
 * 开放数据域（子域）：好友排行榜。
 * 主域 postMessage({ type:'rank', width, height, dpr }) 触发拉取 + 渲染到 sharedCanvas。
 * 独立运行环境：没有主域模块，只能用 wx 开放数据 API。
 */
var sharedCanvas = wx.getSharedCanvas();
var ctx = sharedCanvas.getContext('2d');

var W = 360;
var H = 460;
var D = 1;          // dpr
var list = null;    // 好友数据数组
var selfInfo = null;
var loading = false;
var avatarCache = {}; // url -> Image
var pendingAvatars = 0;

wx.onMessage(function (msg) {
  if (!msg || msg.type !== 'rank') return;
  W = msg.width || 360;
  H = msg.height || 460;
  D = msg.dpr || 1;
  sharedCanvas.width = Math.max(1, Math.floor(W * D));
  sharedCanvas.height = Math.max(1, Math.floor(H * D));
  ctx.setTransform(D, 0, 0, D, 0, 0);
  if (!list) renderLoading();
  fetch();
});

function scoreOf(u) {
  var kv = u.KVDataList || [];
  for (var i = 0; i < kv.length; i++) {
    if (kv[i].key === 'orders') {
      var v = parseInt(kv[i].value, 10);
      return isNaN(v) ? 0 : v;
    }
  }
  return -1;
}

function fetch() {
  if (loading) return;
  loading = true;
  wx.getFriendCloudStorage({
    keyList: ['orders'],
    success: function (res) {
      loading = false;
      list = res.data || [];
      // 没成绩的好友不占榜
      var arr = [];
      for (var i = 0; i < list.length; i++) {
        if (scoreOf(list[i]) >= 0) arr.push(list[i]);
      }
      arr.sort(function (a, b) { return scoreOf(b) - scoreOf(a); });
      list = arr;
      render();
    },
    fail: function () {
      loading = false;
      renderError('好友数据拉取失败，稍后再试');
    }
  });

  wx.getUserInfo({
    openIdList: ['selfOpenId'],
    success: function (res) {
      selfInfo = (res.data && res.data[0]) || null;
      if (list) render();
    },
    fail: function () {}
  });
}

// ---------- 绘制 ----------
var INK = '#4A2E19';
var INK_SOFT = '#7E5A38';
var CREAM = '#FFF8E8';

function roundRect(x, y, w, h, r) {
  r = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.arcTo(x + w, y, x + w, y + r, r);
  ctx.lineTo(x + w, y + h - r);
  ctx.arcTo(x + w, y + h - r, x + w, y + h, r);
  ctx.lineTo(x + r, y + h);
  ctx.arcTo(x + r, y + h, x, y + h - r, r);
  ctx.lineTo(x, y + r);
  ctx.arcTo(x, y + r, x + r, y, r);
  ctx.closePath();
}

function font(size, weight) {
  return (weight || 700) + ' ' + size + 'px "PingFang SC","Microsoft YaHei",Arial,sans-serif';
}

function text(str, x, y, size, color, align, weight) {
  ctx.font = font(size, weight);
  ctx.fillStyle = color;
  ctx.textAlign = align || 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(str, x, y);
}

function ellipsis(str, maxW, size, weight) {
  try {
    ctx.font = font(size, weight);
    if (ctx.measureText(str).width <= maxW) return str;
    while (str.length > 1 && ctx.measureText(str + '…').width > maxW) str = str.slice(0, -1);
    return str + '…';
  } catch (e) {
    // 少数基础库 measureText 不可用：按字数截断兜底
    return str.length > 8 ? str.slice(0, 8) + '…' : str;
  }
}

function clearBg() {
  ctx.fillStyle = CREAM;
  ctx.fillRect(0, 0, W, H);
}

function renderLoading() {
  clearBg();
  text('正在拉取好友战绩…', W / 2, H / 2, 14, INK_SOFT, 'center', 700);
}

function renderError(msg) {
  clearBg();
  text('土豆削削乐 · 好友榜', W / 2, H / 2 - 26, 16, INK, 'center', 900);
  text(msg, W / 2, H / 2 + 6, 12, INK_SOFT, 'center', 600);
}

function medal(rank) {
  if (rank === 1) return '#F2B84B';
  if (rank === 2) return '#C0C6D0';
  if (rank === 3) return '#D9A06B';
  return null;
}

var ROW_H = 52;

function render() {
  clearBg();

  // 标题
  text('削皮好友榜', W / 2, 26, 17, INK, 'center', 900);
  text('比比谁削的订单多', W / 2, 46, 10, INK_SOFT, 'center', 600);

  if (!list || list.length === 0) {
    text('还没有好友上榜', W / 2, H / 2 - 14, 14, INK_SOFT, 'center', 700);
    text('把游戏分享给好友，一起开削！', W / 2, H / 2 + 12, 11, INK_SOFT, 'center', 600);
    return;
  }

  // 自己排最前固定一行（也标注在榜内名次）
  var myIdx = -1;
  if (selfInfo) {
    for (var i = 0; i < list.length; i++) {
      if (list[i].openid === selfInfo.openid) { myIdx = i; break; }
    }
  }

  var top = 62;
  var y = top;

  // 第一行：我的成绩卡
  if (selfInfo) {
    ctx.fillStyle = 'rgba(242,184,75,0.16)';
    roundRect(10, y, W - 20, ROW_H, 12);
    ctx.fill();
    drawRow(selfInfo, myIdx >= 0 ? myIdx + 1 : 0, y, true);
    y += ROW_H + 8;
  }

  for (var r = 0; r < list.length; r++) {
    if (y + ROW_H > H - 6) break;
    var u = list[r];
    if (selfInfo && u.openid === selfInfo.openid) continue;
    drawRow(u, r + 1, y, false);
    y += ROW_H + 6;
  }
}

function drawRow(u, rank, y, isSelf) {
  var padX = 20;
  var ax = padX + 18;
  var cy = y + ROW_H / 2;

  // 头像
  ctx.beginPath();
  ctx.arc(ax, cy, 16, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(184,122,66,0.18)';
  ctx.fill();
  drawAvatar(u.avatarUrl, ax, cy, 16);

  // 名次
  var mx = padX + 2;
  var m = medal(rank);
  if (rank > 0 && m) {
    ctx.beginPath();
    ctx.arc(mx + 2, y + 12, 10, 0, Math.PI * 2);
    ctx.fillStyle = m;
    ctx.fill();
    text(String(rank), mx + 2, y + 12.5, 10, '#FFFDF4', 'center', 900);
  } else if (rank > 0) {
    text(rank + '.', mx + 2, y + 13, 11, INK_SOFT, 'center', 800);
  }

  // 昵称
  var nameX = padX + 42;
  var name = ellipsis(u.nickname || '微信用户', W - nameX - 110, 13, 800);
  text(name, nameX, cy, 13, isSelf ? '#8A5A12' : INK, 'left', 800);

  // 成绩
  text(scoreOf(u) + ' 单', W - padX - 4, cy, 14, isSelf ? '#C98B24' : '#7A4A22', 'right', 900);
}

function drawAvatar(url, x, y, r) {
  if (!url) return;
  var img = avatarCache[url];
  if (!img) {
    pendingAvatars++;
    img = wx.createImage();
    avatarCache[url] = img;
    img.onload = function () {
      pendingAvatars--;
      if (pendingAvatars <= 0) pendingAvatars = 0;
      render();
    };
    img.onerror = function () { pendingAvatars--; };
    img.src = url;
    return;
  }
  if (img.complete && img.width > 0) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.clip();
    ctx.drawImage(img, x - r, y - r, r * 2, r * 2);
    ctx.restore();
  }
}
