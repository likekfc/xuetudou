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
  potatoGroup: null,
  potatoSpin: null,
  potatoRim: null,       // 极细轮廓边（BackSide 1.015x，不会变成鸡蛋壳）
  potatoSkin: null,
  skinCanvas: null,   // 表皮层：只有皮，削皮时被擦掉
  skinCtx: null,
  fleshCanvas: null,  // 果肉层：静态，皮被擦掉的地方透出它
  fleshCtx: null,
  texCanvas: null,    // 合成层 = 果肉 + 表皮，作为唯一贴图（单层土豆）
  texCtx: null,
  peelMask: null,     // 削皮遮罩（小尺寸，只用来统计进度）
  maskCtx: null,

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
  uiDirty: true,   // UI 画布内容变化时才上传纹理（iOS 上每帧全屏上传是最大卡顿源）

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
  // dpr 上限压到 2：iPhone 3 倍屏下像素量减少 56%，UI 层每帧整屏纹理上传也从 ~12MB 降到 ~5MB。
  // 2 倍已经是视网膜清晰度，肉眼几乎无差别；这是 iOS 卡顿收益最大的一项。
  _state.dpr = Math.min(info.pixelRatio || 1, 2);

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

    // dpr≥2（所有 iPhone / 多数 Android）时关掉 MSAA：
    // 2 倍视网膜分辨率下锯齿本就不可见，4x MSAA 全屏开销在 Apple GPU 上非常可观
    _state.renderer = new THREE.WebGLRenderer({ canvas: _state.glCanvas, context: gl, antialias: _state.dpr < 2 });
    _state.renderer.setPixelRatio(1); // 已经手动设了 dpr 倍物理尺寸
    _state.renderer.setSize(_state.W * _state.dpr, _state.H * _state.dpr, false);
    _state.renderer.setClearColor(0xFBF1D9, 1);
    // 色调映射：把高光压回来，避免土豆糊成一片死白（这是之前"看不出3D"的主因）
    if (THREE.ACESFilmicToneMapping !== undefined) {
      _state.renderer.toneMapping = THREE.ACESFilmicToneMapping;
      _state.renderer.toneMappingExposure = 0.95;
    }

    _state.scene = new THREE.Scene();

    // PerspectiveCamera：土豆正前方，略俯
    _state.camera = new THREE.PerspectiveCamera(48, _state.W / _state.H, 0.1, 200);
    _updateOrbiterCamera();

    // 光照 2 盏（环境 + 主光）：MeshStandardMaterial 的片元着色开销随灯数线性涨，
    // iPhone 上 4 盏方向光的 PBR 是明显负担；去掉 rim/fill 后用主光强度补偿亮度
    _state.scene.add(new THREE.AmbientLight(0xffffff, 0.52));
    var key = new THREE.DirectionalLight(0xfff0d4, 1.35);
    key.position.set(4, 6, 5);
    _state.scene.add(key);

    // 土豆（含台面 / 接触阴影 / 描边）
    _buildPotato();

    // UI 层：全屏 quad（canvas 也是 dpr 倍，所以 Plane 也用 dpr 倍尺寸，OrthographicCamera 也设 dpr 倍范围）
    var canvasW = _state.uiCanvas.width;   // W * dpr
    var canvasH = _state.uiCanvas.height;  // H * dpr
    _state.uiTexture = new THREE.CanvasTexture(_state.uiCanvas);
    // UI 是 2D 绘制好的成品，不能再被色调映射二次处理，否则整体会发灰、发闷
    _state.uiTexture.colorSpace = THREE.SRGBColorSpace || THREE.SRGBEncoding;
    _state.uiScene = new THREE.Scene();
    _state.uiCam = new THREE.OrthographicCamera(-canvasW / 2, canvasW / 2, canvasH / 2, -canvasH / 2, 0, 10);
    var uiMat = new THREE.MeshBasicMaterial({ map: _state.uiTexture, transparent: true, depthTest: false, depthWrite: false });
    if (uiMat.toneMapped !== undefined) uiMat.toneMapped = false;
    _state.uiQuad = new THREE.Mesh(new THREE.PlaneGeometry(canvasW, canvasH), uiMat);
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

  // 48 段球面（4608 三角形）：轮廓平滑度与 64 段肉眼几乎无差，
  // 但顶点数/法线计算/三角形求交都省 44%（iPhone 上几何处理也是负担）
  var geo = new THREE.SphereGeometry(1.1, 48, 48);
  // 保存未变形的顶点：每颗土豆按种子重新形变，避免在上一颗的基础上叠加
  _state.geoUnit = new Float32Array(geo.attributes.position.array);
  _state.geoCount = geo.attributes.position.count;
  var pos = geo.attributes.position;
  for (var i = 0; i < pos.count; i++) {
    var x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    var n1 = Math.sin(x * 3.1 + 1.7) * 0.075;
    var n2 = Math.cos(y * 2.7 + 0.9) * 0.055;
    var n3 = Math.sin(z * 4.3 + 2.3) * 0.04;
    var len = Math.sqrt(x * x + y * y + z * z);
    var s = 1 + n1 + n2 + n3;
    // 压扁一点、前后拉长一点，轮廓更接近土豆而不是鸡蛋
    pos.setXYZ(i, x / len * s * 1.02, y / len * s * 0.88, z / len * s * 1.1);
  }
  geo.computeVertexNormals();

  // 三个 512² 画布：表皮 / 果肉 / 合成（合成层才是贴到模型上的纹理）
  var SZ = 512;
  _state.skinCanvas = makeCanvas(SZ, SZ);
  _state.skinCtx = _state.skinCanvas.getContext('2d');
  _state.fleshCanvas = makeCanvas(SZ, SZ);
  _state.fleshCtx = _state.fleshCanvas.getContext('2d');
  _state.texCanvas = makeCanvas(SZ, SZ);
  _state.texCtx = _state.texCanvas.getContext('2d');
  _state.texSize = SZ;

  // 进度遮罩：128² 灰度，笔画落在上面，统计就靠它（不读大图，省性能）
  _state.peelMask = makeCanvas(128, 128);
  _state.maskCtx = _state.peelMask.getContext('2d');

  _drawSkin(_state.skinCtx, SZ, false);
  _drawFlesh(_state.fleshCtx, SZ, false);
  _compositeRegion(0, 0, SZ, SZ);

  _state.potatoSkin = new THREE.CanvasTexture(_state.texCanvas);
  _state.potatoSkin.colorSpace = THREE.SRGBColorSpace || THREE.SRGBEncoding;
  _state.potatoSkin.anisotropy = 8;
  // 关掉 mipmap + 用线性过滤：削痕边缘才干脆，不会糊成一团雾
  _state.potatoSkin.generateMipmaps = false;
  _state.potatoSkin.minFilter = THREE.LinearFilter;
  _state.potatoSkin.magFilter = THREE.LinearFilter;

  // 单层实体：合成后的贴图处处不透明，削掉皮就是果肉，不再是"球套球"
  var mat = new THREE.MeshStandardMaterial({
    map: _state.potatoSkin,
    roughness: 0.62,
    metalness: 0.02
  });

  _state.potato = new THREE.Mesh(geo, mat);
  _state.potato.visible = false;

  // 极细轮廓边：用同一个 geometry 放大 1.015x，BackSide，半透明深棕
  // — 只勾一圈边，不会变成之前那种厚壳鸡蛋（和果肉/台面完全不同）
  var rimGeo = geo.clone();
  _state.potatoRim = new THREE.Mesh(
    rimGeo,
    new THREE.MeshBasicMaterial({ color: 0x6B4226, side: THREE.BackSide, transparent: true, opacity: 0.45, depthWrite: false })
  );
  _state.potatoRim.scale.setScalar(1.015);
  _state.potatoRim.visible = false;

  // 果肉球已移除：表皮之下直接就是果肉贴图，避免再出现"两层蛋壳"
  var spin = new THREE.Group();
  spin.add(_state.potatoRim);
  spin.add(_state.potato);

  var group = new THREE.Group();
  group.add(spin);
  group.visible = false;

  // 极简底盘：半透明浅棕圆盘，给土豆一个"放着"的感觉但不抢戏
  var base = new THREE.Mesh(
    new THREE.CylinderGeometry(1.0, 1.0, 0.06, 48),
    new THREE.MeshBasicMaterial({ color: 0xB88452, transparent: true, opacity: 0.35 })
  );
  base.position.y = -1.05;
  group.add(base);

  _state.potatoSpin = spin;
  _state.potatoGroup = group;
  _state.scene.add(group);

  // 拾取代理：可见土豆是 SphereGeometry(1.1, 64, 64) = 8192 个三角形，
  // 每次射线检测都要全量三角形求交。削皮时每 3px 采样一次、每帧几十次，
  // iPhone 上直接把主线程堵死（表现为"声音在响、画面 2~3 秒后才更新"）。
  // 这里用一个 24×16=768 面的粗球做拾取替身（不进场景、不渲染），
  // UV 约定与可见网格一致，笔刷落点几乎无差别，但三角形数降到 1/10。
  var proxyGeo = new THREE.SphereGeometry(1.1, 24, 16);
  _state.hitProxyBase = new Float32Array(proxyGeo.attributes.position.array);
  // 与可见网格的非等比形变保持一致（y 压扁、z 拉长），避免边缘拾取偏太多
  proxyGeo.scale(1.02, 0.88, 1.1);
  _state.hitProxy = new THREE.Mesh(proxyGeo, new THREE.MeshBasicMaterial());
  _state.hitProxy.matrixAutoUpdate = false;
}

// 简单线性同余随机（种子可复现，不依赖 Math.imul）
function _seedRand(seed) {
  var s = (seed >>> 0) || 1;
  return function () {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

// 每颗土豆按种子重新塑形：胖瘦、长短、表面起伏、弯曲度都不同。
// 同时作用于可见网格和低模拾取替身，保证点击/削皮射线不偏移。
function varyPotato(seed) {
  if (!_state.potato || !_state.geoUnit) return;
  var rnd = _seedRand(seed);

  var sx = 0.93 + rnd() * 0.15;   // 左右胖瘦
  var sy = 0.82 + rnd() * 0.12;   // 上下高矮
  var sz = 1.00 + rnd() * 0.20;   // 前后长度
  var kind = rnd();
  if (kind < 0.18) { sy *= 0.90; sz *= 1.12; }       // 细长型
  else if (kind > 0.84) { sx *= 1.08; sy *= 1.05; }  // 矮胖型

  var p1 = rnd() * 6.2832;
  var p2 = rnd() * 6.2832;
  var p3 = rnd() * 6.2832;
  var amp1 = 0.045 + rnd() * 0.06;
  var amp2 = 0.030 + rnd() * 0.045;
  var amp3 = 0.020 + rnd() * 0.035;
  var bend = (rnd() - 0.5) * 0.11; // 轻微弯腰/不对称

  function deform(arr, unit, count) {
    for (var i = 0; i < count; i++) {
      var ox = unit[i * 3], oy = unit[i * 3 + 1], oz = unit[i * 3 + 2];
      var len = Math.sqrt(ox * ox + oy * oy + oz * oz) || 1;
      var nx = ox / len, ny = oy / len, nz = oz / len;
      var n1 = Math.sin(nx * 3.1 + p1) * amp1;
      var n2 = Math.cos(ny * 2.7 + p2) * amp2;
      var n3 = Math.sin(nz * 4.3 + p3) * amp3;
      var s = 1 + n1 + n2 + n3;
      arr[i * 3]     = nx * s * 1.02 * sx + bend * ny * ny;
      arr[i * 3 + 1] = ny * s * 0.88 * sy;
      arr[i * 3 + 2] = nz * s * 1.10 * sz;
    }
  }

  var geo = _state.potato.geometry;
  deform(geo.attributes.position.array, _state.geoUnit, _state.geoCount);
  geo.attributes.position.needsUpdate = true;
  geo.computeVertexNormals();
  geo.computeBoundingSphere();

  // 描边外壳是独立克隆的 geometry，必须同步成本次形状，否则会和本体错位
  if (_state.potatoRim && _state.potatoRim.geometry) {
    var rimGeo = _state.potatoRim.geometry;
    rimGeo.attributes.position.array.set(geo.attributes.position.array);
    rimGeo.attributes.position.needsUpdate = true;
    rimGeo.computeBoundingSphere();
  }

  if (_state.hitProxy) {
    var pg = _state.hitProxy.geometry;
    var pc = pg.attributes.position.count;
    deform(pg.attributes.position.array, _state.hitProxyBase, pc);
    pg.attributes.position.needsUpdate = true;
    pg.computeBoundingSphere();
  }

  // 表皮整体明暗/暖冷微差（和品种配色相乘，普通土豆之间也有区别）
  if (_state.potato.material && _state.potato.material.color) {
    var t = 0.93 + rnd() * 0.1;
    _state.potato.material.color.setRGB(t, t * (0.96 + rnd() * 0.05), t * (0.90 + rnd() * 0.07));
  }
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

function _drawSkin(sctx, SZ, golden, colors) {
  sctx.globalCompositeOperation = 'source-over';
  sctx.clearRect(0, 0, SZ, SZ);

  var g = sctx.createRadialGradient(SZ * 0.3, SZ * 0.3, 10, SZ / 2, SZ / 2, SZ * 0.75);
  if (colors && colors.top) {
    // 图鉴品种配色（2D/3D 共用一套定义）
    g.addColorStop(0, colors.top);
    g.addColorStop(0.55, colors.mid || colors.top);
    g.addColorStop(1, colors.bottom || colors.top);
  } else if (golden) {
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

// 果肉层：奶白偏黄的土豆肉，带细密淀粉颗粒感
function _drawFlesh(fctx, SZ, golden) {
  fctx.globalCompositeOperation = 'source-over';
  fctx.clearRect(0, 0, SZ, SZ);
  var base = golden ? '#DFC079' : '#D8BE88';
  fctx.fillStyle = base;
  fctx.fillRect(0, 0, SZ, SZ);

  // 淀粉颗粒
  for (var i = 0; i < 900; i++) {
    var x = Math.random() * SZ, y = Math.random() * SZ, r = 0.8 + Math.random() * 2.4;
    fctx.beginPath();
    fctx.arc(x, y, r, 0, Math.PI * 2);
    fctx.fillStyle = Math.random() > 0.45 ? 'rgba(255,246,214,0.32)' : 'rgba(168,136,82,0.30)';
    fctx.fill();
  }
  // 轻微深浅起伏，避免一片死白
  var g = fctx.createRadialGradient(SZ * 0.35, SZ * 0.3, 8, SZ * 0.5, SZ * 0.5, SZ * 0.8);
  g.addColorStop(0, 'rgba(255,252,232,0.16)');
  g.addColorStop(1, 'rgba(156,126,72,0.28)');
  fctx.fillStyle = g;
  fctx.fillRect(0, 0, SZ, SZ);
}

// 合成：果肉打底 + 表皮覆盖，只在 (x,y,w,h) 区域内重算
function _compositeRegion(x, y, w, h) {
  var c = _state.texCtx;
  if (!c) return;
  x = Math.max(0, Math.floor(x));
  y = Math.max(0, Math.floor(y));
  w = Math.min(_state.texSize - x, Math.ceil(w));
  h = Math.min(_state.texSize - y, Math.ceil(h));
  if (w <= 0 || h <= 0) return;
  c.globalCompositeOperation = 'source-over';
  c.clearRect(x, y, w, h);
  c.drawImage(_state.fleshCanvas, x, y, w, h, x, y, w, h);
  c.drawImage(_state.skinCanvas, x, y, w, h, x, y, w, h);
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
  if (_state.potatoRim) _state.potatoRim.visible = v;
  if (v) resetSkin(false);
}

function resetSkin(golden, colors) {
  var SZ = _state.texSize || 512;
  _drawSkin(_state.skinCtx, SZ, !!golden, colors);
  _drawFlesh(_state.fleshCtx, SZ, !!golden);
  _state.wasteGrid = new Uint8Array(WASTE_G * WASTE_G);
  _state.wasteCells = 0;
  _compositeRegion(0, 0, SZ, SZ);
  _state.maskCtx.clearRect(0, 0, _state.peelMask.width, _state.peelMask.height);
  _state.potatoSkin.needsUpdate = true;
  _state.peelDirty = null;
  _state._peelRatio = null;
  _state._peelRatioAt = 0;
}

// 3D 模式的削净率：统计削皮遮罩（128²），结果恒定在 0~1，不会出现负数
function getPeelRatio() {
  if (!_state.maskCtx) return 0;
  var now = Date.now();
  // 250ms 缓存：getImageData 即使是小图也会在 iOS 上同步拉回 GPU 管线，
  // 每秒 4 次足够进度条平滑（进度条本身也是 30fps 重绘）
  if (_state._peelRatio !== null && now - _state._peelRatioAt < 250) {
    return _state._peelRatio;
  }
  try {
    var MSZ = _state.peelMask.width;
    var data = _state.maskCtx.getImageData(0, 0, MSZ, MSZ).data;
    var painted = 0, weighted = 0, totalWeight = 0;
    // 等距柱状投影在高纬度会拉伸，按 cos(纬度) 加权，进度才和眼睛看到的一致
    for (var y = 0; y < MSZ; y++) {
      var lat = ((y + 0.5) / MSZ - 0.5) * Math.PI;
      var wgt = Math.cos(lat);
      if (wgt < 0.15) wgt = 0.15;
      totalWeight += wgt * MSZ;
      var row = y * MSZ;
      for (var x = 0; x < MSZ; x++) {
        if (data[(row + x) * 4 + 3] > 8) weighted += wgt;
      }
    }
    painted = weighted;
    var ratio = totalWeight > 0 ? painted / totalWeight : 0;
    if (ratio < 0) ratio = 0;
    if (ratio > 1) ratio = 1;
    _state._peelRatio = ratio;
    _state._peelRatioAt = now;
    return ratio;
  } catch (e) {
    return _state._peelRatio !== null ? _state._peelRatio : 0;
  }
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

// 削皮：沿轨迹逐点落笔（不再连线，避免 UV 跨接缝时拉出整条长斑）
// 皮被擦掉的地方由合成层直接透出果肉，表面是齐平的
function peelTrail(x1, y1, x2, y2, brushPx, wastePasses) {
  if (!_state.potatoVisible || !_state.potato) return { peeled: false };

  var dx = x2 - x1, dy = y2 - y1;
  var dist = Math.sqrt(dx * dx + dy * dy);
  // 以前每 3px 采样一次：一次 120px 的滑动就是 41 次射线检测。
  // 现在每 6px 一次、单次事件最多 18 个采样点，配合低模拾取替身，
  // 单次触摸移动的三角形求交量从 ~17 万降到 ~1.4 万。
  // 每 8px 采样一次、单次事件最多 12 个采样点：iPhone 触摸事件以 60~120Hz 频率涌入，
  // 配合 768 面低模替身，单次 move 的射线求交量再降 1/3，笔迹连续性依然够用
  var step = 8;
  var steps = Math.min(12, Math.max(1, Math.ceil(dist / step)));
  var hits = [];

  for (var i = 0; i <= steps; i++) {
    var t = i / steps;
    var h = _hitPotato(x1 + dx * t, y1 + dy * t);
    if (h) hits.push(h);
  }
  if (!hits.length) return { peeled: false };

  var SZ = _state.texSize;
  var MSZ = _state.peelMask.width;
  var sctx = _state.skinCtx;
  var mctx = _state.maskCtx;
  var tool = _state.tool;
  var base = (brushPx || _state.toolSize) * 0.5;

  // 每种工具的笔触性格
  var mul = 1.0, rough = 0;
  if (tool === 'fork') { mul = 0.4; }
  else if (tool === 'grater') { mul = 1.05; rough = 0.55; }
  else if (tool === 'steel') { mul = 1.45; rough = 0.95; }

  // 浪费深度阈值（UV 空间）：一次通过同一格子的采样盖章数 ≈ 2r/step + 1，
  // 阈值 = 浪费遍数 × 单遍盖章数 → 遍数语义与 2D 网格一致，且随工具笔宽自适应
  var effR = base * mul;
  var stampsPerPass = Math.max(2, Math.round((2 * effR) / 8) + 1);
  var wThresh = Math.max(8, Math.round((wastePasses || 3.9) * stampsPerPass));

  var minX = SZ, minY = SZ, maxX = 0, maxY = 0;

  sctx.globalCompositeOperation = 'destination-out';
  // destination-out 只认源 alpha：必须重置成不透明纯色，
  // 否则会沿用 _drawSkin 残留的半透明渐变，大部分区域擦不掉（表现为"某些位置刮不掉"）
  sctx.globalAlpha = 1;
  sctx.fillStyle = '#000000';
  mctx.globalCompositeOperation = 'source-over';
  mctx.fillStyle = '#ffffff';

  for (var j = 0; j < hits.length; j++) {
    var hh = hits[j];
    // 等距柱状投影：纬度越高 u 方向越挤，按 cos(纬度) 反向补偿 → 屏幕上笔宽一致
    var lat = (hh.uvY - 0.5) * Math.PI;
    var k = 1 / Math.max(0.35, Math.cos(lat));
    var r = base * mul * k;
    var cx = hh.uvX * SZ;
    var cy = hh.uvY * SZ;
    var jx = rough > 0 ? (Math.random() - 0.5) * r * rough * 0.45 : 0;
    var jy = rough > 0 ? (Math.random() - 0.5) * r * rough * 0.45 : 0;
    var px = cx + jx, py = cy + jy;

    sctx.beginPath();
    sctx.arc(px, py, r, 0, Math.PI * 2);
    sctx.fill();

    // 刀口毛边：沿边缘再点几笔随机小圆，破掉"贴纸"般的直边
    var bites = (tool === 'fork') ? 0 : 3;
    for (var b = 0; b < bites; b++) {
      var ang = Math.random() * Math.PI * 2;
      var rr = r * (0.55 + Math.random() * 0.5);
      sctx.beginPath();
      sctx.arc(px + Math.cos(ang) * rr * 0.85, py + Math.sin(ang) * rr * 0.85, r * (0.22 + Math.random() * 0.25), 0, Math.PI * 2);
      sctx.fill();
    }

    if (tool === 'fork') {
      // 三道平行细刮痕
      for (var f = 0; f < 3; f++) {
        sctx.beginPath();
        sctx.arc(cx, cy + (f - 1) * r * 1.7, r * 0.8, 0, Math.PI * 2);
        sctx.fill();
      }
    }

    // 统计遮罩（小图）
    var mr = Math.max(1, r * 1.1 * MSZ / SZ);
    mctx.beginPath();
    mctx.arc(px * MSZ / SZ, py * MSZ / SZ, mr, 0, Math.PI * 2);
    mctx.fill();

    // 浪费深度（UV 空间累计，旋转免疫）
    _wasteStamp(px, py, r, wThresh);

    // 毛边小圆会超出主笔一圈，脏矩形要按最大外延算，否则边缘那圈皮不会被重新合成
    var ext = (tool === 'fork') ? r * 2.6 : r * 1.8 + 2;
    if (px - ext < minX) minX = px - ext;
    if (py - ext < minY) minY = py - ext;
    if (px + ext > maxX) maxX = px + ext;
    if (py + ext > maxY) maxY = py + ext;
  }

  sctx.globalCompositeOperation = 'source-over';
  sctx.globalAlpha = 1;

  // 关键：以前每个 move 事件都立刻 _compositeRegion + needsUpdate。
  // iPhone 上 drawImage(canvas) 会强制刷新源画布，120Hz 下就是每秒上百次全画布快照，
  // 直接把主线程堵住（表现为“刀在动、声在响，但土豆 2~3 秒后才一次性显出削痕”）。
  // 改为把脏区累积起来，由 render() 每帧统一合成+上传一次。
  var pd = _state.peelDirty;
  if (!pd) {
    _state.peelDirty = { minX: minX, minY: minY, maxX: maxX, maxY: maxY };
  } else {
    if (minX < pd.minX) pd.minX = minX;
    if (minY < pd.minY) pd.minY = minY;
    if (maxX > pd.maxX) pd.maxX = maxX;
    if (maxY > pd.maxY) pd.maxY = maxY;
  }
  return { peeled: true };
}

// ============ 浪费统计（UV 纹理空间） ============
// 2D 网格是屏幕坐标，土豆一转就会把"新表面"误记成"重复刮"。
// 改在 UV 纹理空间累计刮擦深度：与 3D 削净率同一坐标系，旋转免疫。
var WASTE_G = 96;      // 统计网格分辨率
var WASTE_CAP = 240;   // 单格深度上限（防溢出）

function _wasteStamp(px, py, r, thresh) {
  var g = _state.wasteGrid;
  if (!g) return;
  var SZ = _state.texSize || 512;
  var scale = WASTE_G / SZ;
  var cx = px * scale;
  var cy = py * scale;
  var rg = r * scale;
  var x0 = Math.max(0, Math.floor(cx - rg));
  var x1 = Math.min(WASTE_G - 1, Math.floor(cx + rg));
  var y0 = Math.max(0, Math.floor(cy - rg));
  var y1 = Math.min(WASTE_G - 1, Math.floor(cy + rg));
  if (x1 < x0 || y1 < y0) return;
  var rg2 = rg * rg;
  for (var gy = y0; gy <= y1; gy++) {
    var row = gy * WASTE_G;
    for (var gx = x0; gx <= x1; gx++) {
      var ddx = gx + 0.5 - cx;
      var ddy = gy + 0.5 - cy;
      if (ddx * ddx + ddy * ddy > rg2) continue;
      var idx = row + gx;
      var d = g[idx];
      if (d < WASTE_CAP) {
        g[idx] = d + 1;
        if (d + 1 === thresh) _state.wasteCells++;
      }
    }
  }
}

// 落笔时衰减历史深度：抬手换位置，之前的"重复"不再全额记账
function decayWaste() {
  var g = _state.wasteGrid;
  if (!g) return;
  for (var i = 0; i < g.length; i++) g[i] >>= 1;
}

// 浪费占比：达到阈值的格子数 / 全表面格子数（与 2D 的 浪费格/总格数 同语义）
function getWaste() {
  if (!_state.wasteGrid) return 0;
  return Math.min(1, _state.wasteCells / (WASTE_G * WASTE_G));
}

function _hitPotato(xPx, yPx) {  // UI 层是 dpr 倍物理像素，WebGL 也是 dpr 倍
  // 但 Raycaster 的 NDC 归一化是 -1~1，用逻辑坐标就行
  _state.pointer.x = (xPx / _state.W) * 2 - 1;
  _state.pointer.y = -(yPx / _state.H) * 2 + 1;
  _state.raycaster.setFromCamera(_state.pointer, _state.camera);
  // 用低模替身做拾取（矩阵跟随真实土豆，含旋转与缩放）
  var target = _state.hitProxy && _state.potato ? _state.hitProxy : _state.potato;
  if (!target) return null;
  if (target === _state.hitProxy) target.matrixWorld.copy(_state.potato.matrixWorld);
  var hits = _state.raycaster.intersectObject(target, false);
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
  var target = _state.hitProxy || _state.potato;
  if (target === _state.hitProxy) target.matrixWorld.copy(_state.potato.matrixWorld);
  return _state.raycaster.intersectObject(target, false).length > 0;
}

// 让土豆自身旋转（用户手指在空白区滑动时调用）
// 允许任意方向 360° 连续翻转，转到哪面都可以
function rotatePotato(dx, dy) {
  if (!_state.potatoSpin) return;
  _state.potatoSpin.rotation.y += dx * 0.006;  // 水平拖 → 绕 Y 轴（左右翻）
  _state.potatoSpin.rotation.x += dy * 0.005;  // 垂直拖 → 绕 X 轴（上下翻）
  // 不做 clamp，让用户自由翻转到任何角度
}

// 切新土豆时重置旋转角度；seed 存在时给一个轻微的随机初始朝向，
// 这样哪怕形状相近，每颗的"长相角度"也不同
function resetPotatoRotation(seed) {
  if (_state.potatoSpin) {
    if (seed !== undefined && seed !== null) {
      var rnd = _seedRand(seed ^ 0x9e3779b9);
      _state.potatoSpin.rotation.x = (rnd() - 0.5) * 0.5;
      _state.potatoSpin.rotation.y = rnd() * Math.PI * 2;
      _state.potatoSpin.rotation.z = (rnd() - 0.5) * 0.16;
    } else {
      _state.potatoSpin.rotation.x = 0;
      _state.potatoSpin.rotation.y = 0;
      _state.potatoSpin.rotation.z = 0;
    }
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

  // 土豆不可见时（大厅/商店/每日等纯 2D 页面）整段 3D 场景 pass 都是白做的：
  // 直接跳过，只保留 UI 层合成，省掉约一半全屏 GPU 开销。
  if (_state.potatoVisible) {
    // 削皮脏区每帧只合成+上传一次（见 peelTrail 里的说明）
    var pd = _state.peelDirty;
    if (pd) {
      _state.peelDirty = null;
      _compositeRegion(pd.minX, pd.minY, pd.maxX - pd.minX, pd.maxY - pd.minY);
      _state.potatoSkin.needsUpdate = true;
    }
    _state.renderer.autoClear = true;
    _state.renderer.render(_state.scene, _state.camera);
    _state.renderer.autoClear = false;
    _state.renderer.clearDepth();
  } else {
    _state.renderer.autoClear = true;
  }

  // UI 层（不清除深度，用 UI quad 全屏覆盖）
  // 只在 UI 画布真正重绘过后才上传纹理：iPhone 上全屏 texImage2D 一次 ~19MB，
  // 每帧都传 ≈ 1.2GB/s 内存带宽（ProMotion 120Hz 下翻倍），是 iOS 卡顿的头号元凶。
  // UI 层由 Main 以 30fps 节流重绘并 markUIDirty，这里 0 帧跳过、有变化才传。
  if (_state.uiDirty) {
    _state.uiDirty = false;
    _state.uiTexture.needsUpdate = true;
  }
  _state.renderer.render(_state.uiScene, _state.uiCam);
}

// Main.render() 重绘 UI 画布后调用，标记"下一帧 3D 合成时上传 UI 纹理"
function markUIDirty() {
  _state.uiDirty = true;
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
  if (_state.potatoRim) { _state.potatoRim.geometry.dispose(); _state.potatoRim.material.dispose(); _state.potatoRim = null; }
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
  _state.dpr = Math.min(info.pixelRatio || 1, 2);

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
    _state.uiDirty = true; // 画布尺寸变了，强制下一帧重新上传纹理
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
  markUIDirty: markUIDirty,
  getUICtx: getUICtx,
  getUIWidth: getUIWidth,
  getUIHeight: getUIHeight,
  getUICanvas: getUICanvas,
  getGlCanvas: getGlCanvas,
  setPotatoVisible: setPotatoVisible,
  resetSkin: resetSkin,
  varyPotato: varyPotato,
  getPeelRatio: getPeelRatio,
  getWaste: getWaste,
  decayWaste: decayWaste,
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
