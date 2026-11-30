/**
 * render3d v2 — 3D 渲染管线 + OrbitControls + 削皮射线
 *
 * 核心架构：
 *   glCanvas  (上屏, dpr×dpr 物理像素) ← WebGL Three.js
 *   uiCanvas  (离屏, dpr×dpr 物理像素) ← 2D Canvas → 全屏纹理 Quad 叠加
 *
 * 土豆固定在世界原点 (0,0,0)，相机用 OrbitControls 绕转。
 * 交互手势：
 *   - 单指拖拽（PlayScene 中）→ 削皮
 *   - 两指手势（任意场景）→ 旋转 / 缩放视角
 */

var loader = require('./three-loader');
var loadTHREE = loader.loadTHREE;
var isWx = loader.isWx;

var _state = {
  THREE: null,
  initialized: false,

  glCanvas: null,   // WebGL 上屏（物理尺寸 W*dpr × H*dpr）
  uiCanvas: null,   // 离屏 2D（物理尺寸 W*dpr × H*dpr）
  uictx: null,

  renderer: null,
  scene: null,
  camera: null,
  uiScene: null,
  uiCam: null,
  uiQuad: null,
  uiTexture: null,

  potato: null,
  potatoGroup: null,   // 土豆 + 台面 + 接触阴影（整体定位/缩放）
  potatoSpin: null,    // 待机轻微转动，强化立体感
  potatoOutline: null, // 描边壳（BackSide 放大），保证外轮廓清晰
  potatoRim: null,     // 亮边壳（深色背景上勾轮廓）
  boardMesh: null,
  contactShadow: null,
  potatoSkin: null,
  skinCanvas: null,
  skinCtx: null,
  potatoInner: null,

  raycaster: null,
  pointer: null,

  W: 0, H: 0, dpr: 1,

  // OrbitControls 状态
  orbiter: {
    // 球坐标（绕土豆中心）
    radius: 6.2,        // 相机距离
    theta: 0,           // 水平角（绕 Y 轴），0 = 正对
    phi: Math.PI / 2.55, // 垂直角（俯视角），略俯一点透视更明显
    minRadius: 4.5,
    maxRadius: 10,
    minPhi: Math.PI / 6,
    maxPhi: Math.PI / 2 - 0.05,
    targetX: 0, targetY: 0, targetZ: 0,
    // 上一帧拖拽点（用于两指手势旋转计算）
    lastMidX: 0, lastMidY: 0,
    lastDist: 0,
    active: false,    // 是否正在两指控制
    pinchActive: false
  },

  potatoVisible: false,
  peelPaused: false,

  // 工具（削皮 / 叉子 / 刨丝）
  tool: 'knife',
  toolSize: 18
};

function makeCanvas(w, h) {
  var c = isWx ? wx.createCanvas() : document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }

function init() {
  if (_state.initialized) return;
  var info;
  if (isWx) {
    try { info = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync(); } catch (e) { info = { windowWidth: 375, windowHeight: 667, pixelRatio: 2 }; }
  } else {
    info = { windowWidth: window.innerWidth, windowHeight: window.innerHeight, pixelRatio: window.devicePixelRatio || 1 };
  }

  _state.W = info.windowWidth;
  _state.H = info.windowHeight;
  _state.dpr = Math.min(info.pixelRatio || 1, 3);

  // glCanvas：WebGL 上屏（dpr 倍物理像素）
  if (isWx) {
    _state.glCanvas = wx.createCanvas();
    _state.uiCanvas = wx.createCanvas();
  } else {
    _state.glCanvas = document.createElement('canvas');
    _state.glCanvas.style.cssText = 'position:fixed;left:0;top:0;width:' + _state.W + 'px;height:' + _state.H + 'px;display:block;touch-action:none;z-index:0;';
    document.body.appendChild(_state.glCanvas);
    _state.uiCanvas = document.createElement('canvas');
  }
  _state.glCanvas.width = Math.floor(_state.W * _state.dpr);
  _state.glCanvas.height = Math.floor(_state.H * _state.dpr);
  _state.uiCanvas.width = Math.floor(_state.W * _state.dpr);
  _state.uiCanvas.height = Math.floor(_state.H * _state.dpr);
  _state.uictx = _state.uiCanvas.getContext('2d');

  try {
    var THREE = loadTHREE(_state.glCanvas);
    _state.THREE = THREE;

    var gl = _state.glCanvas.getContext('webgl') || _state.glCanvas.getContext('experimental-webgl');
    if (!gl) throw new Error('WebGL context unavailable');

    _state.renderer = new THREE.WebGLRenderer({ canvas: _state.glCanvas, context: gl, antialias: true });
    _state.renderer.setPixelRatio(1); // 已经手动设了 dpr 倍物理尺寸
    _state.renderer.setSize(_state.W * _state.dpr, _state.H * _state.dpr, false);
    _state.renderer.setClearColor(0x2a1a10, 1);
    // 色调映射：把高光压回来，避免土豆糊成一片死白（这是之前"看不出3D"的主因）
    if (THREE.ACESFilmicToneMapping !== undefined) {
      _state.renderer.toneMapping = THREE.ACESFilmicToneMapping;
      _state.renderer.toneMappingExposure = 1.05;
    }

    _state.scene = new THREE.Scene();

    // PerspectiveCamera：土豆正前方，略俯
    _state.camera = new THREE.PerspectiveCamera(48, _state.W / _state.H, 0.1, 200);
    _updateOrbiterCamera();

    // 光照：低环境光 + 明确主光方向 → 亮面/暗面分界清楚，形体才立体
    _state.scene.add(new THREE.AmbientLight(0xffffff, 0.30));
    var key = new THREE.DirectionalLight(0xfff4e0, 1.25);
    key.position.set(4, 6, 5);
    _state.scene.add(key);
    var rim = new THREE.DirectionalLight(0xffb070, 0.75);
    rim.position.set(-5, 3, -5);
    _state.scene.add(rim);
    var fill = new THREE.DirectionalLight(0xfff3d0, 0.18);
    fill.position.set(0, -2.5, 4);
    _state.scene.add(fill);

    // 土豆（含台面 / 接触阴影 / 描边）
    _buildPotato();

    // UI 层：全屏 quad（canvas 也是 dpr 倍，所以 Plane 也用 dpr 倍尺寸，OrthographicCamera 也设 dpr 倍范围）
    var canvasW = _state.uiCanvas.width;   // W * dpr
    var canvasH = _state.uiCanvas.height;  // H * dpr
    _state.uiTexture = new THREE.CanvasTexture(_state.uiCanvas);
    _state.uiScene = new THREE.Scene();
    _state.uiCam = new THREE.OrthographicCamera(-canvasW / 2, canvasW / 2, canvasH / 2, -canvasH / 2, 0, 10);
    _state.uiQuad = new THREE.Mesh(
      new THREE.PlaneGeometry(canvasW, canvasH),
      new THREE.MeshBasicMaterial({ map: _state.uiTexture, transparent: true, depthTest: false, depthWrite: false })
    );
    _state.uiQuad.renderOrder = 999;
    _state.uiScene.add(_state.uiQuad);

    _state.raycaster = new THREE.Raycaster();
    _state.pointer = new THREE.Vector2();

    // 绑定两指手势到 glCanvas（旋转/缩放视角）
    _bindOrbitControls();

    _state.initialized = true;
    console.log('[render3d v2] init ok, W=' + _state.W + ' H=' + _state.H + ' dpr=' + _state.dpr);
  } catch (e) {
    console.error('[render3d] init failed:', e && e.message ? e.message : e);
    throw e;
  }
}

function _updateOrbiterCamera() {
  var o = _state.orbiter;
  var THREE = _state.THREE;
  var x = o.radius * Math.sin(o.phi) * Math.sin(o.theta);
  var y = o.radius * Math.cos(o.phi);
  var z = o.radius * Math.sin(o.phi) * Math.cos(o.theta);
  _state.camera.position.set(o.targetX + x, o.targetY + y, o.targetZ + z);
  _state.camera.lookAt(o.targetX, o.targetY, o.targetZ);
}

function _bindOrbitControls() {
  var canvas = _state.glCanvas;
  var activePointers = {}; // { pointerId: {x, y} }
  var orbiter = _state.orbiter;

  if (isWx) {
    // 微信环境：touch 事件
    wx.onTouchStart(function (e) {
      for (var i = 0; i < e.touches.length; i++) {
        var t = e.touches[i];
        activePointers[t.identifier] = { x: t.clientX, y: t.clientY };
      }
      _onOrbitTouchStart(activePointers);
    });
    wx.onTouchMove(function (e) {
      for (var i = 0; i < e.touches.length; i++) {
        var t = e.touches[i];
        if (activePointers[t.identifier]) {
          activePointers[t.identifier].x = t.clientX;
          activePointers[t.identifier].y = t.clientY;
        }
      }
      _onOrbitTouchMove(activePointers);
    });
    wx.onTouchEnd(function (e) {
      for (var i = 0; i < e.changedTouches.length; i++) {
        delete activePointers[e.changedTouches[i].identifier];
      }
      _onOrbitTouchEnd(activePointers);
    });
    wx.onTouchCancel(function (e) {
      for (var i = 0; i < e.changedTouches.length; i++) {
        delete activePointers[e.changedTouches[i].identifier];
      }
      _onOrbitTouchEnd(activePointers);
    });
  } else {
    canvas.addEventListener('pointerdown', function (ev) {
      canvas.setPointerCapture && canvas.setPointerCapture(ev.pointerId);
      activePointers[ev.pointerId] = { x: ev.clientX, y: ev.clientY };
      _onOrbitTouchStart(activePointers);
    });
    canvas.addEventListener('pointermove', function (ev) {
      if (!activePointers[ev.pointerId]) return;
      activePointers[ev.pointerId].x = ev.clientX;
      activePointers[ev.pointerId].y = ev.clientY;
      _onOrbitTouchMove(activePointers);
    });
    var end = function (ev) {
      delete activePointers[ev.pointerId];
      _onOrbitTouchEnd(activePointers);
    };
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);
  }
}

function _countKeys(obj) { var n = 0; for (var k in obj) if (obj.hasOwnProperty(k)) n++; return n; }

function _onOrbitTouchStart(pointers) {
  var orbiter = _state.orbiter;
  var n = _countKeys(pointers);
  if (n >= 2) {
    orbiter.active = true;
    orbiter.pinchActive = true;
    var ids = Object.keys(pointers);
    var p1 = pointers[ids[0]], p2 = pointers[ids[1]];
    orbiter.lastMidX = (p1.x + p2.x) / 2;
    orbiter.lastMidY = (p1.y + p2.y) / 2;
    orbiter.lastDist = Math.hypot(p1.x - p2.x, p1.y - p2.y);
  }
}

function _onOrbitTouchMove(pointers) {
  var orbiter = _state.orbiter;
  var n = _countKeys(pointers);
  if (n < 2) return;
  var ids = Object.keys(pointers);
  var p1 = pointers[ids[0]], p2 = pointers[ids[1]];
  var midX = (p1.x + p2.x) / 2;
  var midY = (p1.y + p2.y) / 2;
  var dist = Math.hypot(p1.x - p2.x, p1.y - p2.y);

  var dx = midX - orbiter.lastMidX;
  var dy = midY - orbiter.lastMidY;
  orbiter.lastMidX = midX;
  orbiter.lastMidY = midY;

  // 旋转：水平拖 → theta, 垂直拖 → phi
  orbiter.theta -= dx * 0.006;
  orbiter.phi = clamp(orbiter.phi - dy * 0.005, orbiter.minPhi, orbiter.maxPhi);

  // 缩放：捏合
  var dscale = orbiter.lastDist / dist;
  if (dscale > 0 && dscale < 5) {
    orbiter.radius = clamp(orbiter.radius * dscale, orbiter.minRadius, orbiter.maxRadius);
  }
  orbiter.lastDist = dist;

  _updateOrbiterCamera();
}

function _onOrbitTouchEnd(pointers) {
  var orbiter = _state.orbiter;
  var n = _countKeys(pointers);
  if (n < 2) {
    orbiter.active = false;
    orbiter.pinchActive = false;
  }
}

// ============ 土豆 ============

function _buildPotato() {
  var THREE = _state.THREE;

  var geo = new THREE.SphereGeometry(1.1, 64, 64);
  var pos = geo.attributes.position;
  for (var i = 0; i < pos.count; i++) {
    var x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    // 噪声幅度必须收住：表面最小半径要大于内部果肉球半径，否则果肉会从凹处穿出来
    var n1 = Math.sin(x * 3.1 + 1.7) * 0.05;
    var n2 = Math.cos(y * 2.7 + 0.9) * 0.03;
    var n3 = Math.sin(z * 4.3 + 2.3) * 0.02;
    var len = Math.sqrt(x * x + y * y + z * z);
    var s = 1 + n1 + n2 + n3;
    pos.setXYZ(i, x / len * s, y / len * s * 0.98, z / len * s * 1.06);
  }
  geo.computeVertexNormals();

  // 表皮纹理 512×512（更清晰）
  _state.skinCanvas = makeCanvas(512, 512);
  var sctx = _state.skinCtx = _state.skinCanvas.getContext('2d');
  _drawSkin(sctx, 512, false);

  _state.potatoSkin = new THREE.CanvasTexture(_state.skinCanvas);
  _state.potatoSkin.colorSpace = THREE.SRGBColorSpace || THREE.SRGBEncoding;
  _state.potatoSkin.anisotropy = 8;

  // 关键：擦除用的是 destination-out（RGBA 归零），必须开启 transparent，
  // 否则透明像素会被当成黑色不透明，削过的地方直接变黑洞。
  var mat = new THREE.MeshStandardMaterial({
    map: _state.potatoSkin,
    roughness: 0.62,
    metalness: 0.02,
    transparent: true,
    alphaTest: 0.01
  });

  _state.potato = new THREE.Mesh(geo, mat);
  _state.potato.visible = false;
  _state.potato.renderOrder = 2;

  // 描边：两层背面壳
  //   内层深棕 → 贴住土豆外缘的暗描边
  //   外层暖米色 → 在深色背景上勾出一圈亮边，保证轮廓一定看得见
  var outlineGeo = geo.clone();
  _state.potatoOutline = new THREE.Mesh(
    outlineGeo,
    new THREE.MeshBasicMaterial({ color: 0x2E1A0C, side: THREE.BackSide })
  );
  _state.potatoOutline.scale.setScalar(1.03);
  _state.potatoOutline.visible = false;

  var rimGeo = geo.clone();
  _state.potatoRim = new THREE.Mesh(
    rimGeo,
    new THREE.MeshBasicMaterial({ color: 0xFFDCA8, side: THREE.BackSide })
  );
  _state.potatoRim.scale.setScalar(1.052);
  _state.potatoRim.visible = false;

  // 果肉：半径明显小于表皮最小半径（1.1*0.9≈0.99），削开后才会从缺口露出来
  var innerGeo = new THREE.SphereGeometry(0.93, 48, 48);
  _state.potatoInner = new THREE.Mesh(innerGeo, new THREE.MeshStandardMaterial({ color: 0xF6E2AC, roughness: 0.72 }));
  _state.potatoInner.scale.setScalar(1.0);
  _state.potatoInner.visible = false;

  // 待机转动节点：放土豆/果肉/描边，绕 Y 轴轻微摆动，让高光流动（3D 感最直观的来源）
  var spin = new THREE.Group();
  spin.add(_state.potatoInner);
  spin.add(_state.potato);
  spin.add(_state.potatoOutline);
  spin.add(_state.potatoRim);

  var group = new THREE.Group();
  group.add(spin);
  group.visible = false;

  // 木质台面（两级圆盘，做出厚度和亮面）——半径收小，别压到下方进度卡
  var boardBase = new THREE.Mesh(
    new THREE.CylinderGeometry(1.58, 1.62, 0.14, 48),
    new THREE.MeshStandardMaterial({ color: 0x7A4A22, roughness: 0.95 })
  );
  boardBase.position.y = -1.10;
  var boardTop = new THREE.Mesh(
    new THREE.CircleGeometry(1.53, 48),
    new THREE.MeshStandardMaterial({ color: 0xC08A50, roughness: 0.82 })
  );
  boardTop.rotation.x = -Math.PI / 2;
  boardTop.position.y = -1.005;
  group.add(boardBase);
  group.add(boardTop);
  _state.boardMesh = boardTop;

  // 接触阴影（径向渐变贴图，压在台面上）
  var shadowTex = _makeShadowTexture(THREE);
  var contact = new THREE.Mesh(
    new THREE.PlaneGeometry(2.2, 2.2),
    new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, opacity: 0.85, depthWrite: false })
  );
  contact.rotation.x = -Math.PI / 2;
  contact.position.y = -0.998;
  group.add(contact);
  _state.contactShadow = contact;

  _state.potatoSpin = spin;
  _state.potatoGroup = group;
  _state.scene.add(group);
}

// 径向渐变阴影贴图：中心深、边缘透明
function _makeShadowTexture(THREE) {
  var size = 128;
  var c = makeCanvas(size, size);
  var g2 = c.getContext('2d');
  var rg = g2.createRadialGradient(size / 2, size / 2, size * 0.06, size / 2, size / 2, size * 0.5);
  rg.addColorStop(0, 'rgba(0,0,0,0.85)');
  rg.addColorStop(0.45, 'rgba(0,0,0,0.5)');
  rg.addColorStop(1, 'rgba(0,0,0,0)');
  g2.fillStyle = rg;
  g2.fillRect(0, 0, size, size);
  var tex = new THREE.CanvasTexture(c);
  return tex;
}

function _drawSkin(sctx, SZ, golden) {
  sctx.globalCompositeOperation = 'source-over';
  sctx.clearRect(0, 0, SZ, SZ);

  var g = sctx.createRadialGradient(SZ * 0.3, SZ * 0.3, 10, SZ / 2, SZ / 2, SZ * 0.75);
  if (golden) {
    g.addColorStop(0, '#EEC65A'); g.addColorStop(0.6, '#D19A2E'); g.addColorStop(1, '#9C6512');
  } else {
    // 表皮压深一档：和奶白的果肉拉开对比，削过的痕迹才看得出来
    g.addColorStop(0, '#B87A42'); g.addColorStop(0.55, '#94602F'); g.addColorStop(1, '#5E3A18');
  }
  sctx.fillStyle = g;
  sctx.fillRect(0, 0, SZ, SZ);

  for (var i = 0; i < 600; i++) {
    var rx = Math.random() * SZ, ry = Math.random() * SZ, rs = 0.5 + Math.random() * 3;
    sctx.beginPath(); sctx.arc(rx, ry, rs, 0, Math.PI * 2);
    sctx.fillStyle = Math.random() > 0.5 ? 'rgba(255,225,170,0.12)' : 'rgba(52,26,6,0.24)';
    sctx.fill();
  }
  var eyes = 8 + Math.floor(Math.random() * 6);
  for (var e = 0; e < eyes; e++) {
    var ex = Math.random() * SZ, ey = Math.random() * SZ, er = 2 + Math.random() * 5;
    sctx.beginPath();
    if (sctx.ellipse) sctx.ellipse(ex, ey, er * 1.3, er, Math.random() * 3, 0, Math.PI * 2);
    else sctx.arc(ex, ey, er, 0, Math.PI * 2);
    sctx.fillStyle = 'rgba(40,18,4,0.6)'; sctx.fill();
  }
  var hg = sctx.createRadialGradient(SZ * 0.2, SZ * 0.2, 4, SZ * 0.2, SZ * 0.2, SZ * 0.7);
  hg.addColorStop(0, 'rgba(255,244,206,0.22)'); hg.addColorStop(1, 'rgba(255,244,206,0)');
  sctx.fillStyle = hg; sctx.fillRect(0, 0, SZ, SZ);
}

// ============ 对外 API ============

function getUICtx() { return _state.uictx; }
function getUIWidth() { return _state.W; }
function getUIHeight() { return _state.H; }
function getUICanvas() { return _state.uiCanvas; }
function getGlCanvas() { return _state.glCanvas; }

function setPotatoVisible(v) {
  _state.potatoVisible = !!v;
  if (_state.potatoGroup) _state.potatoGroup.visible = !!v;
  if (_state.potato) _state.potato.visible = v;
  if (_state.potatoInner) _state.potatoInner.visible = v;
  if (_state.potatoOutline) _state.potatoOutline.visible = v;
  if (_state.potatoRim) _state.potatoRim.visible = v;
  if (v) {
    _drawSkin(_state.skinCtx, _state.skinCanvas.width, false);
    _state.potatoSkin.needsUpdate = true;
  }
}

function resetSkin(golden) {
  _drawSkin(_state.skinCtx, _state.skinCanvas.width, !!golden);
  _state.potatoSkin.needsUpdate = true;
}

// 设置工具：knife 削皮刀 / fork 叉子（细刮痕）/ grater 刨丝器（大面）/ steel 钢丝球（最粗）
function setTool(toolName) {
  _state.tool = toolName || 'knife';
  if (toolName === 'fork') _state.toolSize = 8;
  else if (toolName === 'grater') _state.toolSize = 28;
  else if (toolName === 'steel') _state.toolSize = 36;
  else _state.toolSize = 18;
}
function getTool() { return _state.tool; }

// 削皮：单段或连续轨迹
// brushPx: UI 层绘制的笔刷屏幕像素
function peelTrail(x1, y1, x2, y2, brushPx) {
  if (!_state.potatoVisible || !_state.potato) return { peeled: false };

  var dx = x2 - x1, dy = y2 - y1;
  var dist = Math.sqrt(dx * dx + dy * dy);
  var step = 3;
  var steps = Math.max(1, Math.ceil(dist / step));
  var peeled = false;
  var hits = [];

  for (var i = 0; i <= steps; i++) {
    var t = i / steps;
    var h = _hitPotato(x1 + dx * t, y1 + dy * t);
    if (h) { peeled = true; hits.push(h); }
  }

  if (!peeled) return { peeled: false };

  var sctx = _state.skinCtx;
  var SZ = _state.skinCanvas.width;
  var tool = _state.tool;
  var baseBrush = brushPx || _state.toolSize;

  if (tool === 'fork') {
    // 叉子：细而深的刮痕（destination-in，在已削皮区域内再刮）
    sctx.globalCompositeOperation = 'destination-out';
    sctx.lineCap = 'round';
    sctx.lineJoin = 'round';
    for (var k = 0; k < 3; k++) { // 3 道叉齿
      var offset = (k - 1) * 4; // 纹素偏移
      if (hits.length >= 2) {
        sctx.beginPath();
        sctx.moveTo(hits[0].uvX * SZ, hits[0].uvY * SZ + offset);
        for (var i2 = 1; i2 < hits.length; i2++) {
          sctx.lineTo(hits[i2].uvX * SZ, hits[i2].uvY * SZ + offset);
        }
        sctx.lineWidth = 1.5;
        sctx.stroke();
      }
    }
  } else if (tool === 'grater' || tool === 'steel') {
    // 刨丝器 / 钢丝球：大面积擦除，钢丝球更宽更糙
    sctx.globalCompositeOperation = 'destination-out';
    sctx.lineCap = 'round';
    sctx.lineJoin = 'round';
    var wideMul = (tool === 'steel') ? 3.0 : 2.2;
    if (hits.length >= 2) {
      sctx.beginPath();
      sctx.moveTo(hits[0].uvX * SZ, hits[0].uvY * SZ);
      for (var i3 = 1; i3 < hits.length; i3++) {
        sctx.lineTo(hits[i3].uvX * SZ, hits[i3].uvY * SZ);
      }
      sctx.lineWidth = baseBrush * wideMul;
      sctx.stroke();
    }
    // 刨出来的细碎纹理（destination-in 在已削皮区域内画细条纹）
    sctx.globalCompositeOperation = 'destination-out';
    for (var g = 0; g < hits.length; g += 2) {
      var hh = hits[g];
      sctx.beginPath();
      sctx.arc(hh.uvX * SZ + (Math.random() - 0.5) * 4, hh.uvY * SZ + (Math.random() - 0.5) * 4, 2 + Math.random() * 2, 0, Math.PI * 2);
      sctx.fill();
    }
  } else {
    // 削皮刀：圆润笔刷
    sctx.globalCompositeOperation = 'destination-out';
    sctx.lineCap = 'round';
    sctx.lineJoin = 'round';
    if (hits.length >= 2) {
      sctx.beginPath();
      sctx.moveTo(hits[0].uvX * SZ, hits[0].uvY * SZ);
      for (var i4 = 1; i4 < hits.length; i4++) {
        sctx.lineTo(hits[i4].uvX * SZ, hits[i4].uvY * SZ);
      }
      sctx.lineWidth = baseBrush * 1.8;
      sctx.stroke();
    }
    for (var j = 0; j < hits.length; j += 3) {
      sctx.beginPath();
      sctx.arc(hits[j].uvX * SZ, hits[j].uvY * SZ, baseBrush * 0.9, 0, Math.PI * 2);
      sctx.fill();
    }
  }

  _state.potatoSkin.needsUpdate = true;
  return { peeled: true };
}

function _hitPotato(xPx, yPx) {
  var THREE = _state.THREE;
  // UI 层是 dpr 倍物理像素，WebGL 也是 dpr 倍
  // 但 Raycaster 的 NDC 归一化是 -1~1，用逻辑坐标就行
  _state.pointer.x = (xPx / _state.W) * 2 - 1;
  _state.pointer.y = -(yPx / _state.H) * 2 + 1;
  _state.raycaster.setFromCamera(_state.pointer, _state.camera);
  var hits = _state.raycaster.intersectObject(_state.potato, false);
  if (!hits.length) return null;
  var hit = hits[0];
  if (!hit.uv) return null;
  return { uvX: hit.uv.x, uvY: 1 - hit.uv.y, point: hit.point };
}

// 仅射线检测 — 点 (xPx, yPx) 是否命中土豆 mesh
function hitTestPotato(xPx, yPx) {
  if (!_state.potatoVisible || !_state.potato) return false;
  _state.pointer.x = (xPx / _state.W) * 2 - 1;
  _state.pointer.y = -(yPx / _state.H) * 2 + 1;
  _state.raycaster.setFromCamera(_state.pointer, _state.camera);
  return _state.raycaster.intersectObject(_state.potato, false).length > 0;
}

// 让土豆自身旋转（用户手指在黑色空白区域滑动时调用）
// dx / dy: 屏幕像素偏移量
function rotatePotato(dx, dy) {
  if (!_state.potatoSpin) return;
  var yaw = dx * 0.005;      // 水平拖 → 绕 Y 轴
  var pitch = dy * 0.004;    // 垂直拖 → 绕 X 轴
  _state.potatoSpin.rotation.y += yaw;
  _state.potatoSpin.rotation.x += pitch;
  // 限制俯仰，别让土豆翻过去（避免削皮手感错乱）
  _state.potatoSpin.rotation.x = clamp(_state.potatoSpin.rotation.x, -0.6, 0.6);
}

// 切新土豆时重置旋转角度
function resetPotatoRotation() {
  if (_state.potatoSpin) {
    _state.potatoSpin.rotation.x = 0;
    _state.potatoSpin.rotation.y = 0;
  }
}

// 旋转到指定角度（切场景动画用）
function orbitTo(theta, phi) {
  _state.orbiter.theta = theta;
  _state.orbiter.phi = clamp(phi, _state.orbiter.minPhi, _state.orbiter.maxPhi);
  _updateOrbiterCamera();
}

// 渲染循环
function render(t, dt) {
  if (!_state.initialized) return;

  // 3D 层
  _state.renderer.autoClear = true;
  _state.renderer.render(_state.scene, _state.camera);

  // UI 层（不清除深度，用 UI quad 全屏覆盖）
  _state.renderer.autoClear = false;
  _state.renderer.clearDepth();
  _state.uiTexture.needsUpdate = true;
  _state.renderer.render(_state.uiScene, _state.uiCam);
}

function setClearColor(hex, alpha) {
  if (!_state.renderer) return;
  _state.renderer.setClearColor(hex != null ? hex : 0x2a1a10, alpha != null ? alpha : 1);
}

function setPeelPaused(paused) { _state.peelPaused = !!paused; }

// 按 2D 层传入的屏幕逻辑坐标 (x, y) 与半径 r，定位并缩放 3D 土豆。
// 土豆放在相机轨道目标处（lookAt 目标即土豆），两指旋转始终绕土豆本身；
// 这里主要校准缩放，使土豆在屏幕上的视觉半径 ≈ r（逻辑像素），与 UI 层 HUD 布局对齐。
function positionPotato(x, y, r) {
  if (!_state.initialized || !_state.potatoGroup || !_state.camera) return;
  var THREE = _state.THREE;
  var fov = (_state.camera.fov || 48) * Math.PI / 180;
  var dist = _state.orbiter.radius || 6.2;
  var halfH = _state.H / 2;
  var tanHalf = Math.tan(fov / 2) || 0.001;
  var baseR = 1.1; // 土豆几何半径
  var apparentR = baseR * halfH / (dist * tanHalf); // 当前视觉半径（逻辑 px）
  var s = apparentR > 0 ? (r || 100) / apparentR : 1;
  _state.potatoGroup.scale.setScalar(s);
  _state.potatoScreen = { x: x, y: y, r: r };

  // 把土豆中心移到屏幕点 (x, y) 对应的世界位置，并让轨道目标跟随
  try {
    var v = new THREE.Vector3((x / _state.W) * 2 - 1, -(y / _state.H) * 2 + 1, 0.5);
    v.unproject(_state.camera);
    var dir = v.sub(_state.camera.position).normalize();
    var p = _state.camera.position.clone().add(dir.multiplyScalar(dist));
    _state.potatoGroup.position.copy(p);
    _state.orbiter.targetX = p.x;
    _state.orbiter.targetY = p.y;
    _state.orbiter.targetZ = p.z;
    _updateOrbiterCamera();
    _applyViewOffset();
  } catch (e) {
    console.warn('[render3d] positionPotato offset skipped:', e && e.message);
  }
}

// 轨道相机永远把 target 放在屏幕正中；用视图偏移把它挪回 (x, y)，
// 这样 3D 土豆和 UI（进度卡、工具栏）才对得齐。
function _applyViewOffset() {
  if (!_state.camera || !_state.camera.setViewOffset || !_state.potatoScreen) return;
  var x = _state.potatoScreen.x;
  var y = _state.potatoScreen.y;
  _state.camera.setViewOffset(
    _state.W, _state.H,
    _state.W / 2 - x, _state.H / 2 - y,
    _state.W, _state.H
  );
  _state.camera.updateProjectionMatrix();
}

function dispose() {
  if (_state.potatoGroup) { _state.scene.remove(_state.potatoGroup); _state.potatoGroup = null; }
  if (_state.potato) { _state.potato.geometry.dispose(); _state.potato.material.dispose(); _state.potato = null; }
  if (_state.potatoOutline) { _state.potatoOutline.geometry.dispose(); _state.potatoOutline.material.dispose(); _state.potatoOutline = null; }
  if (_state.potatoRim) { _state.potatoRim.geometry.dispose(); _state.potatoRim.material.dispose(); _state.potatoRim = null; }
  if (_state.potatoInner) { _state.potatoInner.geometry.dispose(); _state.potatoInner.material.dispose(); _state.potatoInner = null; }
  if (_state.renderer) { _state.renderer.dispose(); _state.renderer = null; }
  _state.initialized = false;
}

// 窗口尺寸变化时同步：物理画布、渲染视口、相机宽高比、UI 正交相机与 quad 尺寸。
// 3D 模式下 uiCanvas 物理尺寸由这里管理，Platform 按其实际宽度反推 dpr，保持绘制比例一致。
function resize() {
  if (!_state.initialized) return;
  var info;
  if (isWx) {
    try { info = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync(); } catch (e) { info = { windowWidth: _state.W, windowHeight: _state.H, pixelRatio: _state.dpr }; }
  } else {
    info = { windowWidth: window.innerWidth, windowHeight: window.innerHeight, pixelRatio: window.devicePixelRatio || 1 };
  }
  _state.W = info.windowWidth;
  _state.H = info.windowHeight;
  _state.dpr = Math.min(info.pixelRatio || 1, 3);

  if (_state.glCanvas) {
    _state.glCanvas.width = Math.floor(_state.W * _state.dpr);
    _state.glCanvas.height = Math.floor(_state.H * _state.dpr);
    // 浏览器里 glCanvas 是 CSS 定位的画布：CSS 尺寸必须跟着窗口一起改，
    // 否则 Platform 按 getBoundingClientRect 反推出的 dpr 会错（UI 被放大/错位）
    if (!isWx && _state.glCanvas.style) {
      _state.glCanvas.style.width = _state.W + 'px';
      _state.glCanvas.style.height = _state.H + 'px';
    }
  }
  if (_state.uiCanvas) {
    _state.uiCanvas.width = Math.floor(_state.W * _state.dpr);
    _state.uiCanvas.height = Math.floor(_state.H * _state.dpr);
  }

  if (_state.renderer) {
    _state.renderer.setPixelRatio(1);
    _state.renderer.setSize(_state.W * _state.dpr, _state.H * _state.dpr, false);
  }
  if (_state.camera) {
    _state.camera.aspect = _state.W / _state.H;
    _state.camera.updateProjectionMatrix();
  }

  // UI 层：quad 与正交相机范围跟随 uiCanvas 物理尺寸，保证纹理铺满视口
  var canvasW = _state.uiCanvas.width;
  var canvasH = _state.uiCanvas.height;
  if (_state.uiCam) {
    _state.uiCam.left = -canvasW / 2;
    _state.uiCam.right = canvasW / 2;
    _state.uiCam.top = canvasH / 2;
    _state.uiCam.bottom = -canvasH / 2;
    _state.uiCam.updateProjectionMatrix();
  }
  if (_state.uiQuad && _state.uiQuad.geometry && _state.uiQuad.geometry.parameters) {
    var baseW = _state.uiQuad.geometry.parameters.width || canvasW;
    var baseH = _state.uiQuad.geometry.parameters.height || canvasH;
    _state.uiQuad.scale.set(canvasW / baseW, canvasH / baseH, 1);
  }

  // 视口变化后重新把土豆对齐回原来的屏幕位置
  if (_state.potatoScreen) {
    _state.potatoScreen.x = _state.W / 2;
    _applyViewOffset();
  }
}

module.exports = {
  init: init,
  getUICtx: getUICtx,
  getUIWidth: getUIWidth,
  getUIHeight: getUIHeight,
  getUICanvas: getUICanvas,
  getGlCanvas: getGlCanvas,
  setPotatoVisible: setPotatoVisible,
  resetSkin: resetSkin,
  setTool: setTool,
  getTool: getTool,
  peelTrail: peelTrail,
  hitTestPotato: hitTestPotato,
  rotatePotato: rotatePotato,
  resetPotatoRotation: resetPotatoRotation,
  orbitTo: orbitTo,
  setClearColor: setClearColor,
  setPeelPaused: setPeelPaused,
  positionPotato: positionPotato,
  render: render,
  resize: resize,
  dispose: dispose
};
