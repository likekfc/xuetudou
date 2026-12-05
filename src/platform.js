/**
 * 平台适配层：同一套代码跑在微信小游戏与浏览器里。
 */
var isWx = typeof wx !== 'undefined' && typeof wx.createCanvas === 'function';

var Platform = {
  isWx: isWx,
  canvas: null,
  ctx: null,
  W: 0,
  H: 0,
  dpr: 1,
  safeTop: 0,
  safeBottom: 0,
  _touches: null,
  _externalCanvas: false,

  // opts: { canvas: 外部传入的 canvas（3D 模式下是离屏 uiCanvas）, touchCanvas: 浏览器模式下接收 pointer 事件的可见 canvas }
  init: function (touchHandlers, opts) {
    opts = opts || {};
    var info = this._windowInfo();
    this.dpr = Math.min(info.pixelRatio || 1, 2.5);
    this.W = info.windowWidth;
    this.H = info.windowHeight;
    this.safeTop = info.safeTop || 0;
    this.safeBottom = info.safeBottom || 0;

    if (opts.canvas) {
      // 3D 模式：外部传入离屏 canvas 当 UI 绘制目标，物理尺寸由 render3d 管理
      this._externalCanvas = true;
      this.canvas = opts.canvas;
      this.touchCanvas = opts.touchCanvas || opts.canvas;
    } else if (isWx) {
      this.canvas = wx.createCanvas();
      this.touchCanvas = this.canvas;
    } else {
      this.canvas = document.getElementById('game');
      if (!this.canvas) {
        this.canvas = document.createElement('canvas');
        this.canvas.id = 'game';
        document.body.appendChild(this.canvas);
      }
      this.touchCanvas = this.canvas;
      this.W = Math.round(this.canvas.getBoundingClientRect().width) || info.windowWidth;
      this.H = Math.round(this.canvas.getBoundingClientRect().height) || info.windowHeight;
    }

    if (!opts.canvas) {
      // 非 3D 模式：自己创建画布，按 dpr 设物理尺寸
      this.canvas.width = Math.floor(this.W * this.dpr);
      this.canvas.height = Math.floor(this.H * this.dpr);
    } else if (this.canvas) {
      // 3D 模式：物理尺寸由 render3d 设定，这里按画布实际宽度反推 dpr，
      // 保证 ctx.setTransform(dpr) 绘制的 UI 铺满整张纹理，避免右侧留黑边、触摸错位。
      this.dpr = (this.canvas.width || 1) / Math.max(1, this.W);
    }
    this.ctx = this.canvas.getContext('2d');

    this._bindTouch(touchHandlers || {});
    this._bindResize();

    if (isWx && wx.setKeepScreenOn) {
      try { wx.setKeepScreenOn({ keepScreenOn: true }); } catch (e) {}
    }
    return this;
  },

  _windowInfo: function () {
    if (isWx) {
      var info = null;
      try {
        info = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync();
      } catch (e) {
        info = { windowWidth: 375, windowHeight: 667, pixelRatio: 2 };
      }
      var safe = info.safeArea || null;
      return {
        windowWidth: info.windowWidth,
        windowHeight: info.windowHeight,
        pixelRatio: info.pixelRatio,
        safeTop: safe ? Math.max(0, safe.top) : 0,
        safeBottom: safe ? Math.max(0, info.windowHeight - safe.bottom) : 0
      };
    }
    var w = window.innerWidth;
    var h = window.innerHeight;
    var el = document.getElementById('game');
    if (el) {
      var r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) { w = r.width; h = r.height; }
    }
    return { windowWidth: w, windowHeight: h, pixelRatio: window.devicePixelRatio || 1, safeTop: 0, safeBottom: 0 };
  },

  resize: function () {
    var info = this._windowInfo();
    this.dpr = Math.min(info.pixelRatio || 1, 2.5);
    if (isWx) {
      this.W = info.windowWidth;
      this.H = info.windowHeight;
    } else if (this.touchCanvas && this.touchCanvas.getBoundingClientRect) {
      var r = this.touchCanvas.getBoundingClientRect();
      this.W = Math.round(r.width) || info.windowWidth;
      this.H = Math.round(r.height) || info.windowHeight;
    } else {
      this.W = info.windowWidth;
      this.H = info.windowHeight;
    }
    this.safeTop = info.safeTop;
    this.safeBottom = info.safeBottom;
    if (!this._externalCanvas) {
      // 非 3D 模式：自己管理画布尺寸
      this.canvas.width = Math.floor(this.W * this.dpr);
      this.canvas.height = Math.floor(this.H * this.dpr);
    } else if (this.canvas) {
      // 3D 模式：画布由 render3d.resize() 同步，这里只按其实际尺寸反推 dpr
      this.dpr = (this.canvas.width || 1) / Math.max(1, this.W);
    }
  },

  _bindResize: function () {
    var self = this;
    if (isWx) {
      if (wx.onWindowResize) {
        wx.onWindowResize(function () { self.resize(); if (self.onResize) self.onResize(); });
      }
    } else {
      window.addEventListener('resize', function () { self.resize(); if (self.onResize) self.onResize(); });
      window.addEventListener('orientationchange', function () {
        setTimeout(function () { self.resize(); if (self.onResize) self.onResize(); }, 120);
      });
    }
  },

  _bindTouch: function (h) {
    var self = this;
    function point(t) {
      return { x: t.clientX != null ? t.clientX : t.x, y: t.clientY != null ? t.clientY : t.y };
    }
    if (isWx) {
      wx.onTouchStart(function (e) {
        var t = e.touches && e.touches[0];
        if (!t) return;
        self._touches = e.touches;
        if (h.start) h.start(point(t));
      });
      wx.onTouchMove(function (e) {
        var t = e.touches && e.touches[0];
        if (!t) return;
        if (h.move) h.move(point(t));
      });
      wx.onTouchEnd(function (e) {
        var t = (e.changedTouches && e.changedTouches[0]) || (e.touches && e.touches[0]);
        if (t && h.end) h.end(point(t));
      });
      wx.onTouchCancel(function (e) {
        var t = (e.changedTouches && e.changedTouches[0]) || (e.touches && e.touches[0]);
        if (t && h.end) h.end(point(t));
      });
    } else {
      var dragging = false;
      var toLocal = function (ev) {
        var r = self.touchCanvas.getBoundingClientRect();
        return {
          x: (ev.clientX - r.left) * (self.W / r.width),
          y: (ev.clientY - r.top) * (self.H / r.height)
        };
      };
      this.touchCanvas.addEventListener('pointerdown', function (ev) {
        ev.preventDefault();
        dragging = true;
        if (self.touchCanvas.setPointerCapture) {
          try { self.touchCanvas.setPointerCapture(ev.pointerId); } catch (e) {}
        }
        if (h.start) h.start(toLocal(ev));
      });
      this.touchCanvas.addEventListener('pointermove', function (ev) {
        if (!dragging) return;
        ev.preventDefault();
        if (h.move) h.move(toLocal(ev));
      });
      var up = function (ev) {
        if (!dragging) return;
        dragging = false;
        if (h.end) h.end(toLocal(ev));
      };
      this.touchCanvas.addEventListener('pointerup', up);
      this.touchCanvas.addEventListener('pointercancel', up);
      this.touchCanvas.addEventListener('contextmenu', function (ev) { ev.preventDefault(); });
    }
  },

  onHide: function (cb) {
    if (isWx && wx.onHide) { try { wx.onHide(cb); } catch (e) {} }
    else if (!isWx) {
      document.addEventListener('visibilitychange', function () { if (document.hidden) cb(); });
    }
  },

  onShow: function (cb) {
    if (isWx && wx.onShow) { try { wx.onShow(cb); } catch (e) {} }
    else if (!isWx) {
      document.addEventListener('visibilitychange', function () { if (!document.hidden) cb(); });
    }
  },

  createOffscreen: function (w, h) {
    var c;
    if (isWx) c = wx.createCanvas();
    else c = document.createElement('canvas');
    c.width = Math.max(1, Math.floor(w));
    c.height = Math.max(1, Math.floor(h));
    return c;
  },

  getStorage: function (key) {
    try {
      if (isWx) return wx.getStorageSync(key);
      var raw = window.localStorage.getItem(key);
      return raw ? JSON.parse(raw) : '';
    } catch (e) { return ''; }
  },

  setStorage: function (key, value) {
    try {
      if (isWx) { wx.setStorageSync(key, value); return true; }
      window.localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch (e) { return false; }
  },

  haptic: function (type) {
    if (isWx) {
      try {
        if (wx.vibrateShort) wx.vibrateShort({ type: type || 'light' });
      } catch (e) {}
      return;
    }
    if (navigator.vibrate) {
      try { navigator.vibrate(type === 'heavy' ? 24 : 10); } catch (e) {}
    }
  },

  share: function (title, text, query) {
    if (isWx && wx.shareAppMessage) {
      try {
        wx.shareAppMessage({ title: title, query: query || '' });
        return true;
      } catch (e) {}
    }
    if (!isWx && navigator.share) {
      try {
        navigator.share({ title: title, text: text || title, url: location.href });
        return true;
      } catch (e) {}
    }
    return false;
  },

  // 带图分享：canvas 为离屏画的分享卡，导出临时图片后随消息发出
  shareCard: function (title, canvas) {
    if (isWx && wx.shareAppMessage) {
      var img = '';
      try {
        if (canvas && canvas.toTempFilePathSync) {
          img = canvas.toTempFilePathSync({
            x: 0,
            y: 0,
            width: canvas.width,
            height: canvas.height,
            destWidth: canvas.width,
            destHeight: canvas.height
          });
        }
      } catch (e) {}
      try {
        wx.shareAppMessage({ title: title, imageUrl: img || undefined });
        return true;
      } catch (e) {}
    }
    return this.share(title, '来比比谁削得薄，浪费得少！');
  },

  reportEvent: function (name, data) {
    if (isWx && wx.reportEvent) {
      try { wx.reportEvent(name, data || {}); return; } catch (e) {}
    }
    if (!isWx && typeof console !== 'undefined') {
      console.log('[event]', name, data || {});
    }
  },

  // 右上角菜单：开启「发送给朋友」「分享到朋友圈」
  enableShareMenu: function () {
    if (!isWx) return false;
    try {
      if (wx.showShareMenu) {
        wx.showShareMenu({ withShareTicket: true, menus: ['shareAppMessage', 'shareTimeline'] });
      }
      return true;
    } catch (e) { return false; }
  },

  onShareAppMessage: function (fn) {
    if (isWx && wx.onShareAppMessage) {
      try { wx.onShareAppMessage(fn); } catch (e) {}
    }
  },

  onShareTimeline: function (fn) {
    if (isWx && wx.onShareTimeline) {
      try { wx.onShareTimeline(fn); } catch (e) {}
    }
  },

  // ---------- 开放数据域（好友排行榜） ----------
  getOpenDataContext: function () {
    if (isWx && wx.getOpenDataContext) {
      try { return wx.getOpenDataContext(); } catch (e) {}
    }
    return null;
  },

  // 上报核心成绩（子域好友榜用）：value 为累计完成订单数
  setUserScore: function (value) {
    if (isWx && wx.setUserCloudStorage) {
      try {
        wx.setUserCloudStorage({
          KVDataList: [{ key: 'orders', value: String(value) }]
        });
        return true;
      } catch (e) {}
    }
    return false;
  },

  now: function () {
    return Date.now();
  },

  raf: function (fn) {
    if (isWx) return requestAnimationFrame(fn);
    return window.requestAnimationFrame(fn);
  },

  // ---------- 隐私授权与异常上报 ----------
  // 查询是否需要隐私授权（后台配置了指引且用户未同意时 needAuthorization 为 true）
  getPrivacySetting: function (cb) {
    if (isWx && wx.getPrivacySetting) {
      try {
        wx.getPrivacySetting({
          success: function (res) { cb && cb(res); },
          fail: function () { cb && cb({ needAuthorization: false }); }
        });
        return;
      } catch (e) {}
    }
    if (cb) cb({ needAuthorization: false });
  },

  // 注册「需要隐私授权」回调，拿到 resolve；画布弹窗点同意时调用 resolve 即走官方授权
  onNeedPrivacyAuthorization: function (cb) {
    if (isWx && wx.onNeedPrivacyAuthorization) {
      try { wx.onNeedPrivacyAuthorization(cb); return true; } catch (e) {}
    }
    return false;
  },

  // 用户点同意：优先官方 resolve，否则降级触发系统授权弹窗
  agreePrivacy: function (resolve) {
    if (resolve) {
      try { resolve({ event: 'agree', buttonId: 'pp-agree-btn' }); return true; } catch (e) {}
    }
    if (isWx && wx.requirePrivacyAuthorize) {
      try { wx.requirePrivacyAuthorize({}); return true; } catch (e) {}
    }
    return false;
  },

  // 拒绝授权：按官方要求上报 disagree，但不退出游戏、不阻断主流程。
  // 拒绝后仅关闭依赖个人信息的能力（好友榜），单机玩法/存档/广告不受影响。
  disagreePrivacy: function (resolve) {
    if (resolve) {
      try { resolve({ event: 'disagree' }); return true; } catch (e) {}
    }
    return false;
  },

  // 自定义隐私弹窗曝光时必须上报 exposureAuthorization
  exposePrivacy: function (resolve) {
    if (resolve) {
      try { resolve({ event: 'exposureAuthorization' }); return true; } catch (e) {}
    }
    return false;
  },

  // 监听未捕获的 JS 异常，便于线上排查（需在 mp 后台配置自定义分析事件 js_error）
  onError: function (cb) {
    if (isWx && wx.onError) { try { wx.onError(cb); return true; } catch (e) {} }
    return false;
  },

  exitMiniProgram: function () {
    if (isWx && wx.exitMiniProgram) { try { wx.exitMiniProgram({}); } catch (e) {} }
  },

  openSetting: function () {
    if (isWx && wx.openSetting) { try { wx.openSetting({}); } catch (e) {} }
  }
};

module.exports = Platform;
