/**
 * 全局配置：数值、广告位、文案。
 * 上线前把 ads.enabled 改为 true，并填入微信流量主后台的真实广告位 ID。
 */
var CONFIG = {
  version: '1.0.0',
  title: '超级土豆削削乐',
  tagline: '拇指削皮 · 越削越上头',
  saveKey: 'potato_please_save_v1',

  // 出版/备案信息：必须与 mp 后台「设置-游戏设置-资质管理」审核通过的内容一致。
  // 上线前把 copyright 填成著作权人全称；如取得版号，再补 isbn/publisher。
  publisher: {
    copyright: '',          // 例：张三 / XX科技有限公司
    isbn: '',               // 仅取得网络游戏出版物号后填写，切勿编造
    publisher: '',          // 出版服务单位（有版号时填写）
    filingNote: '抵制不良游戏 · 拒绝盗版游戏'
  },

  // 【上线三步】① 微信公众平台开通「流量主」② 创建广告位拿到 adUnitId ③ enabled 改 true 并填入 ID。
  // 安全降级：enabled=true 但 ID 留空时会自动走演示广告，不会崩溃；真机发布前务必填真实 ID。
  privacy: {
    // 《用户隐私保护指引》需在微信公众平台后台「设置 → 服务内容声明 → 用户隐私保护指引」填写，
    // 这里仅用于画布弹窗文案，名称需与后台指引标题一致。
    agreementName: '《用户隐私保护指引》'
  },

  ads: {
    enabled: false,
    rewardedAdUnitId: '',
    interstitialAdUnitId: '',
    bannerAdUnitId: '',
    // 演示模式：未配置广告位时用内置演示广告体验变现流程。
    // 首发按“方案一”关闭：无真实广告位时不弹演示广告，所有广告入口同步隐藏，
    // 待累计 UV>500 开通流量主、填入广告位 ID 并置 enabled=true 后再开启。
    demoAds: false,
    demoRewardedSeconds: 5,
    demoInterstitialSeconds: 3,
    // 插屏：每完成 N 单触发一次，且距离上次至少 90 秒；首单不打扰
    interstitialEveryOrders: 3,
    interstitialCooldownMs: 90000,
    firstOrdersWithoutInterstitial: 2
  },

  play: {
    grid: 88,
    stampStep: 2.3,
    baseBrush: 16.5,
    brushPerKnife: 1.05,
    // 同一块果肉被反复刮到的“深度”，超过阈值才算浪费。
    // 单次笔宽通过同一格子约叠 2*brush/stampStep ≈ 14 层深度，
    // 80 ≈ 单笔内来回刮 6 遍才记账；配合落笔时深度减半的宽恕机制。
    wasteDepthBase: 80,
    wasteDepthPerGlove: 2.0,
    targetBase: 0.86,
    targetPerOrder: 0.003,
    targetMax: 0.9,
    completeDelay: 0.18
  },

  order: {
    timeBase: 44,
    timePerPotato: 16,
    timePerHourglass: 6,
    baseCoins: 20,
    coinsPerOrder: 9,
    coinsPerPotato: 4,
    goldenEvery: 5,
    goldenPeel: 0.95,
    maxPotatoes: 7
  },

  grades: [
    { key: 'S', name: '完美', minWaste: 0, maxWaste: 0.02, mul: 1.7, color: '#F2B84B' },
    { key: 'A', name: '优秀', minWaste: 0.02, maxWaste: 0.045, mul: 1.35, color: '#7FB069' },
    { key: 'B', name: '合格', minWaste: 0.045, maxWaste: 0.08, mul: 1.12, color: '#8AA6C0' },
    { key: 'C', name: '勉强', minWaste: 0.08, maxWaste: 1, mul: 0.92, color: '#B08B6E' }
  ],

  upgrades: [
    {
      id: 'knife',
      name: '削皮刀',
      icon: 'knife',
      max: 10,
      start: 1,
      baseCost: 100,
      growth: 1.55,
      brief: '削皮更宽，一刀带走更多皮'
    },
    {
      id: 'gloves',
      name: '防割手套',
      icon: 'gloves',
      max: 8,
      start: 0,
      baseCost: 150,
      growth: 1.62,
      brief: '减少手滑，浪费判定更宽容'
    },
    {
      id: 'bucket',
      name: '军需木桶',
      icon: 'bucket',
      max: 10,
      start: 1,
      baseCost: 130,
      growth: 1.6,
      brief: '每单土豆币收益提升'
    },
    {
      id: 'machine',
      name: '自动削皮机',
      icon: 'machine',
      max: 10,
      start: 0,
      baseCost: 240,
      growth: 1.66,
      brief: '离线也在替你削土豆，持续产出'
    },
    {
      id: 'hourglass',
      name: '加时沙漏',
      icon: 'hourglass',
      max: 5,
      start: 0,
      baseCost: 180,
      growth: 1.72,
      brief: '每张军需订单额外增加时间'
    }
  ],

  // 削皮工具：全部靠任务解锁，解锁后可用金币升级。
  // brushMul  ×基础笔宽（越大一刀带走越多皮，削净越快）
  // wasteMul  ×浪费判定宽容度（越小越不容易伤到果肉；<1 更精准，>1 更容易削过头）
  // unlock    为 null 表示默认拥有
  tools: [
    {
      id: 'knife', name: '削皮刀', icon: 'knife',
      desc: '一刀一条，稳当省心',
      brushMul: 1.0, wasteMul: 1.0,
      unlock: null, costBase: 90, costGrowth: 1.55
    },
    {
      id: 'fork', name: '叉子', icon: 'fork',
      desc: '窄刃精修，几乎不浪费，但削得慢',
      brushMul: 0.52, wasteMul: 0.45,
      unlock: { stat: 'ordersDone', need: 3, text: '完成 3 张订单' },
      costBase: 120, costGrowth: 1.6
    },
    {
      id: 'grater', name: '刨丝器', icon: 'grater',
      desc: '大面快削，效率高但容易削过头',
      brushMul: 1.9, wasteMul: 1.85,
      unlock: { stat: 'potatoesPeeled', need: 12, text: '累计削净 12 颗土豆' },
      costBase: 150, costGrowth: 1.65
    },
    {
      id: 'steel', name: '钢丝球', icon: 'steel',
      desc: '暴力粗削，覆盖最广，浪费最高',
      brushMul: 2.55, wasteMul: 2.7,
      unlock: { stat: 'sGrades', need: 2, text: '获得 2 次 S 评级' },
      costBase: 200, costGrowth: 1.7
    }
  ],

  tool: {
    maxLevel: 5,
    brushPerLevel: 0.06,  // 每级笔宽 +6%
    wastePerLevel: 0.05,  // 每级浪费 ×0.95（最低 0.4）
    wasteFloor: 0.4
  },

  // 土豆图鉴品种：订单按 weight 加权随机刷出（金土豆仍由 goldenEvery 固定出）。
  // size 为半径倍率；colors 覆盖 2D/3D 表皮配色。
  potatoTypes: [
    { id: 'common', name: '田园土豆', desc: '军需处最常见的口粮', weight: 58, size: 1, colors: null },
    { id: 'red', name: '红皮兄弟', desc: '皮薄肉糯，削着顺手', weight: 14, size: 1, colors: { top: '#CE7B58', mid: '#AC5238', bottom: '#7C3320', edge: '#542015' } },
    { id: 'purple', name: '紫罗兰', desc: '稀有的紫色品种，削出来很好看', weight: 10, size: 1, colors: { top: '#9C86C9', mid: '#7C64A8', bottom: '#5A4378', edge: '#3D2C55' } },
    { id: 'giant', name: '巨无霸', desc: '个头大了一圈，皮也厚', weight: 8, size: 1.22, colors: { top: '#C08A55', mid: '#9E683A', bottom: '#6E421F', edge: '#4C2C12' } },
    { id: 'mini', name: '小不点', desc: '小小一颗，几刀就削完', weight: 8, size: 0.8, colors: { top: '#D2A46A', mid: '#B3834C', bottom: '#7E5526', edge: '#583714' } },
    { id: 'golden', name: '金土豆', desc: '每 5 单必出一颗，需削净 95%', weight: 0, size: 1, golden: true, colors: { top: '#F5D06B', mid: '#E2AC3F', bottom: '#B97C1F', edge: '#8A5A12' } }
  ],

  dailyRewards: [30, 40, 55, 70, 90, 120, 180],

  quests: [
    { id: 'orders', text: '完成 2 张军需订单', target: 2, reward: 35 },
    { id: 'potatoes', text: '削完 10 个土豆', target: 10, reward: 40 },
    { id: 'sgrade', text: '获得 1 次 S 评级', target: 1, reward: 55 },
    { id: 'waste', text: '单颗浪费低于 1.5%', target: 1, reward: 45 }
  ],

  idle: {
    coinsPerMinutePerLevel: 3,
    maxOfflineHours: 8
  },

  chest: {
    cooldownMs: 3 * 60 * 60 * 1000,
    minCoins: 45,
    maxCoins: 90
  },

  theme: {
    bgTop: '#F9EBCB',
    bgBottom: '#E7CFA3',
    wall: '#F3E2C2',
    wallLine: '#E2CBA4',
    counter: '#C08A50',
    counterDark: '#9A6738',
    ink: '#4A2E19',
    inkSoft: '#7E5A38',
    cream: '#FFF8E8',
    skin: '#B87A42',
    skinDark: '#7E4A20',
    flesh: '#F8E6B4',
    fleshDark: '#E4C07C',
    green: '#6FA85E',
    greenDark: '#4C7E40',
    gold: '#F2B84B',
    goldDark: '#C98B24',
    red: '#D9694F',
    blue: '#6C9FC4',
    white: '#FFFFFF',
    shadow: 'rgba(70,40,15,0.18)'
  },

  // 3D 渲染（Three.js）配置。
  // Task 1 技术验证已完成，spike 默认关闭。
  // 如需重新跑 3D 验证，把 spike 改为 true。
  render3d: {
    spike: false
  }
};

module.exports = CONFIG;
