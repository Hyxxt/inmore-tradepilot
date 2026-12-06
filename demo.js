'use strict';
// 演示环境专用：冷启动时自动建账号并播种一份可操作的台账。
// 只在 TRADEPILOT_DEMO=1 时由 server.js 调用，正常部署不受影响。
const DEMO_BUYERS = [
  ['Ahmed Al-Farsi', 'Al-Farsi Motors', 'UAE · Dubai', 'Jebel Ali', 'ahmed@example.com', '+971 50 000 0000'],
  ['Carlos Mendoza', 'Autos del Pacífico', 'Mexico · Manzanillo', 'Manzanillo', 'carlos@example.com', '+52 33 0000 0000'],
  ['Dmitri Volkov', 'TransAuto LLC', 'Russia · Novorossiysk', 'Novorossiysk', 'dmitri@example.com', '+7 900 000 0000'],
  ['Sarah Wanjiku', 'Nairobi Auto Hub', 'Kenya · Nairobi', 'Mombasa', 'sarah@example.com', '+254 700 000000'],
  ['Luis Herrera', 'AndesEV', 'Chile · Santiago', 'Valparaíso', 'luis@example.com', '+56 9 0000 0000'],
  ['Fatima Bello', 'Lagos EV Center', 'Nigeria · Lagos', 'Lagos', 'fatima@example.com', '+234 800 000 0000'],
  ['Omar Haddad', 'Gulf Auto Import', 'UAE · Dubai', 'Jebel Ali', 'omar@example.com', '+971 50 000 0001'],
  ['Elena Petrova', 'Baltic Motors', 'Latvia · Riga', 'Hamburg', 'elena@example.com', '+371 2000 0000'],
  ['Miguel Santos', 'Brasil EV', 'Brazil · São Paulo', 'Santos', 'miguel@example.com', '+55 11 0000 0000'],
  ['Aisha Rahman', 'Karachi Auto', 'Pakistan · Karachi', 'Karachi', 'aisha@example.com', '+92 300 0000000'],
  ['John Mensah', 'Accra Mobility', 'Ghana · Accra', 'Lagos', 'john@example.com', '+233 20 000 0000'],
  ['Youssef Karim', 'Casablanca Motors', 'Morocco · Casablanca', 'Casablanca', 'youssef@example.com', '+212 600 000000'],
  ['Priya Nair', 'Chennai Imports', 'India · Chennai', 'Karachi', 'priya@example.com', '+91 90000 00000'],
  ['Tomás Rojas', 'Santiago Fleet', 'Chile · Santiago', 'San Antonio', 'tomas@example.com', '+56 9 0000 0001'],
  ['Nurlan Sadykov', 'Almaty Auto', 'Kazakhstan · Almaty', 'Hamburg', 'nurlan@example.com', '+7 700 000 0000'],
  ['Grace Mwangi', 'Mombasa Motors', 'Kenya · Mombasa', 'Mombasa', 'grace@example.com', '+254 710 000000'],
  ['Ali Hassan', 'Djibouti Fleet', 'Djibouti · Djibouti', 'Djibouti', 'ali@example.com', '+253 77 000000'],
  ['Sofia Rossi', 'Milano Auto', 'Italy · Milan', 'Hamburg', 'sofia@example.com', '+39 02 0000 0000'],
];

function demoDate(offsetDays) {
  const date = new Date();
  date.setDate(date.getDate() + offsetDays);
  return date.toLocaleDateString('sv-SE');
}

function buildProducts() {
  return [
    { id: 'P-DEMO-01', name: 'urban electric SUV A1', type: 'EV SUV', spec: '1.5L + 110 km EV range', fob: 16800, moq: 4, per40: 6, leadDays: 35, aliases: ['A1', 'suv a1'], active: true },
    { id: 'P-DEMO-02', name: 'compact electric sedan B2', type: 'EV Sedan', spec: '420 km pure electric', fob: 13600, moq: 6, per40: 8, leadDays: 30, aliases: ['B2', 'sedan b2'], active: true },
    { id: 'P-DEMO-03', name: 'hybrid MPV C3', type: 'PHEV MPV', spec: '1.5T + 180 km EV range', fob: 21500, moq: 3, per40: 4, leadDays: 45, aliases: ['C3', 'mpv c3'], active: true },
  ];
}

// 与前端 daily.js 的 buildDemoLeads 保持同一套文案与节奏，保证演示观感一致。
// owners[0] 必须存在（管理员）；owners[1] 为可选销售，存在时每 3 条询盘分 1 条给销售，
// 否则用 sales 账号登录会看到空工作台，演示时看不出「数据按角色隔离」这件事。
function buildLeads(owners, products) {
  const now = Date.now();
  const quantities = [20, 10, 6, 8, 5, 12, 24, 4, 15, 30, 7, 18, 9, 3, 40, 11, 2, 25];
  const followOffsets = [-3, 0, 0, 2, 5, null, 1, -1, 7, null, 3, 0, null, 4, -2, 10, 1, null];
  const actions = [
    '发送 FOB 参考价并确认当年款型', '核对海运费后发 CIF 报价', '确认 MOQ 与交期', '安排 40HQ 混装方案',
    '', '发送完整规格书', '确认付款条款', '跟进 3% 折扣申请', '准备形式发票', '',
    '确认目的港运费', '安排视频验车', '发送价格表', '确认电池质保', '', '确认船期', '发送合同草案', '',
  ];
  const year = new Date().getFullYear();
  return DEMO_BUYERS.map((buyer, i) => {
    const [name, company, country, port, email, phone] = buyer;
    const product = products[i % products.length];
    const qty = quantities[i];
    const first = name.split(' ')[0];
    const templates = [
      `Hi, this is ${name} from ${company}. We need ${qty} units of ${product.name}. Please send your best FOB price and lead time to ${port}.`,
      `Buenos días, ¿tienen ${product.name} disponible? Necesito ${qty} unidades CIF ${port}. ¿Cuál es el precio y el plazo de entrega?`,
      `Здравствуйте! Нам нужно ${qty} единиц ${product.name}. Подскажите цену FOB, срок производства и условия оплаты.`,
      `مرحباً، نحتاج ${qty} وحدة من ${product.name}. ما هو أفضل سعر FOB ومدة التسليم؟`,
      `Please send your latest price list for electric vehicles. We distribute in ${country} and plan monthly orders.`,
    ];
    let initial = templates[i % templates.length];
    if (i % 4 === 0 && i % 5 !== 4) {
      initial += `\n\nAlso please confirm the ${year} model year, battery warranty and whether mixed models can share one 40HQ container.`;
    }
    const lastMinutes = 12 + i * 37;
    const items = [];
    const add = (from, text, minutesAgo, channel) => {
      if (!text) return;
      items.push({
        id: 'M-demo-' + i + '-' + items.length,
        from, text,
        at: new Date(now - minutesAgo * 60000).toISOString(),
        ...(channel ? { channel } : {}),
      });
    };
    add('them', initial, lastMinutes + 55);
    if (i % 2 === 0) add('us', `Thanks ${first} — noted. I will send the FOB reference and confirm freight to ${port}.`, lastMinutes + 38, i % 4 === 0 ? '邮件' : 'WhatsApp');
    if (i % 3 === 0) add('them', ['What is the MOQ and production lead time?', 'Can you do 3% better if we increase the order?', 'Please confirm the container capacity and the next sailing schedule.', 'Do you support T/T 30/70 and which documents are included?'][i % 4], lastMinutes + 20);
    if (i % 4 === 1) add('us', 'Happy to help. Let me check the current allocation and come back today.', lastMinutes + 8, 'WhatsApp');
    add('them', ['Please confirm the price and availability this week.', 'Looking forward to your quotation.', 'Please include the CIF total and payment terms.', 'We are mainly interested in SUVs under USD 20,000 FOB.'][i % 4], lastMinutes);
    if (i % 4 === 0) {
      add('them', 'One more question: can you arrange third-party inspection before shipment?', lastMinutes - 4);
      add('us', 'Yes — SGS or BV inspection can be arranged before loading. I will add it to the PI.', lastMinutes - 6, 'WhatsApp');
      add('them', 'Perfect. Please confirm the deposit terms and the earliest sailing date as well.', lastMinutes - 9);
    } else if (i % 5 === 2) {
      add('them', 'Also please send photos of the actual unit and the loading plan.', lastMinutes - 3);
      add('us', 'Will do — photos and the 40HQ loading plan will follow tomorrow morning.', lastMinutes - 6, '邮件');
    }
    items.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
    const followOffset = followOffsets[i];
    const owner = owners[i % 3 === 0 && owners[1] ? 1 : 0];
    return {
      id: 'L-demo-' + i + '-' + now,
      name, company, country, port, email, phone,
      ownerId: owner.id, owner: owner.name, demo: true,
      stage: 'inquiry',
      followDate: followOffset === null ? '' : demoDate(followOffset),
      nextAction: actions[i] || '',
      createdAt: items[0].at,
      messages: items,
      lastRun: null,
    };
  });
}

const DEFAULT_SETTINGS = {
  seller: 'InMore Auto Trading Co., Ltd.（演示数据）',
  address: 'Guangzhou, Guangdong, China',
  bank: 'Bank of China, Guangzhou Branch · Account 0000000000 · SWIFT BKCHCNBJ',
  payment: '30% T/T deposit, 70% before shipment',
  loadingPort: 'Guangzhou or Shenzhen, China',
  validDays: 30,
};

// 幂等播种：有账号就不重复建，有询盘就不覆盖。
function seed(storage, auth, options = {}) {
  const password = String(options.password || process.env.TRADEPILOT_DEMO_PASSWORD || 'Demo1234!');
  const done = { users: [], leads: 0 };
  if (auth.count() === 0) {
    const admin = auth.create({ username: 'admin', name: '演示管理员', role: 'admin', password, mustChange: false });
    auth.create({ username: 'sales', name: '演示销售', role: 'sales', password, mustChange: false });
    done.users.push(admin.username);
  }
  const admin = auth.byUsername('admin') || auth.users[0];
  const sales = auth.byUsername('sales');
  const current = storage.load();
  if (!current.state || !Array.isArray(current.state.leads) || current.state.leads.length === 0) {
    const products = buildProducts();
    const state = {
      products,
      leads: buildLeads(sales ? [admin, sales] : [admin], products),
      quotes: [],
      contracts: [],
      approvals: [],
      pdfArchive: {},
      settings: { ...DEFAULT_SETTINGS },
    };
    storage.write({ revision: (current.revision || 0) + 1, serials: {}, state });
    done.leads = state.leads.length;
  }
  return done;
}

module.exports = { seed, buildProducts, buildLeads, DEMO_BUYERS };
