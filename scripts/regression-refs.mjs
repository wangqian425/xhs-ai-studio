// 回归验证：背景图（带人物）+ 白底产品图 两图换装
//   → 产品图先被转成白底产品图（去掉模特和手），再传给成片模型
//   → 参考图传入顺序为「背景 → 白底产品图」（背景图占第 1 张主体锚点）
//   → 提示词里带「参考图清单」「服装整体替换」「背景人物保留」的硬性约束
//
// 覆盖两条路径：
//   A. 模板带背景图，生成 4 张（产品图逐张轮换）
//   B. 模板不带背景图，生成 3 张（空场景，模特由模型生成）
const BASE = process.env.BASE_URL ?? 'http://localhost:3000';

/**
 * 站点现在需要登录，脚本先登录拿 Cookie，后面所有请求都带上。
 * 管理员账号从环境变量取，默认用 seed 出来的 admin/admin123456。
 */
const ADMIN_USER = process.env.ADMIN_USERNAME ?? 'admin';
const ADMIN_PASS = process.env.ADMIN_PASSWORD ?? 'admin123456';
let COOKIE = '';

/**
 * 所有接口统一返回信封 { code, msg, data }。
 * 这里把 data 拆出来，失败时把 msg 一并带出来，方便排查。
 */
async function j(path, init) {
  const headers = { ...(init?.headers ?? {}) };
  if (COOKIE) headers.Cookie = COOKIE;
  const res = await fetch(BASE + path, { ...init, headers });
  const text = await res.text();
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = { msg: text.slice(0, 300) };
  }
  const env =
    body && typeof body === 'object' && 'data' in body
      ? body
      : { code: res.ok ? 0 : res.status, msg: '', data: body };
  return { status: res.status, code: env.code, msg: env.msg, data: env.data };
}

/** 登录并保存会话 Cookie */
async function login() {
  const res = await fetch(BASE + '/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: ADMIN_USER, password: ADMIN_PASS }),
  });
  if (!res.ok) throw new Error(`登录失败（HTTP ${res.status}）：${ADMIN_USER}`);
  const setCookie = res.headers.getSetCookie?.() ?? [];
  COOKIE = setCookie.map((c) => c.split(';')[0]).join('; ');
  if (!COOKIE) throw new Error('登录成功但没有拿到会话 Cookie');
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function makeImage(color) {
  const { default: sharp } = await import('sharp');
  return sharp({
    create: { width: 400, height: 500, channels: 3, background: color },
  })
    .png()
    .toBuffer();
}

/** 上传一张图，返回 asset */
async function upload(name, color, fields) {
  const form = new FormData();
  form.append('file', new Blob([await makeImage(color)], { type: 'image/png' }), name);
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  const up = await j('/api/uploads', { method: 'POST', body: form });
  if (up.status !== 200) throw new Error(`上传失败 ${name}: ${JSON.stringify(up.data)}`);
  return up.data.assets[0];
}

/** 等任务跑完 */
async function waitJob(jobId) {
  let job = null;
  for (let i = 0; i < 60; i++) {
    await sleep(2000);
    job = (await j(`/api/jobs/${jobId}`)).data;
    if (job.status === 'succeeded' || job.status === 'failed') break;
  }
  return job;
}

/** 取任务每次模型调用送出的参考图 */
async function generations(jobId) {
  const { PrismaClient } = await import('@prisma/client');
  const prisma = new PrismaClient();
  const gens = await prisma.generation.findMany({
    where: { jobId },
    orderBy: { createdAt: 'asc' },
  });
  const rows = gens.map((g) => ({
    refs: (g.requestJson?.refs ?? []).map(String),
    prompt: String(g.requestJson?.prompt ?? ''),
    negative: String(g.requestJson?.negative ?? ''),
  }));
  await prisma.$disconnect();
  return rows;
}

/** 取任务落库的资产（按 role 过滤） */
async function assetsByRole(jobId, role) {
  const { PrismaClient } = await import('@prisma/client');
  const prisma = new PrismaClient();
  const rows = await prisma.asset.findMany({ where: { jobId, role } });
  await prisma.$disconnect();
  return rows;
}

const BG = { r: 30, g: 90, b: 160 };
const PRODUCTS = [
  { r: 240, g: 200, b: 100 },
  { r: 100, g: 240, b: 200 },
];

const main = async () => {
  const failures = [];
  const check = (cond, msg) => {
    console.log(`${cond ? '  ✓' : '  ✗'} ${msg}`);
    if (!cond) failures.push(msg);
  };

  const { PrismaClient } = await import('@prisma/client');
  const prisma = new PrismaClient();

  await login();
  console.log(`  已登录：${ADMIN_USER}`);

  // ---------- 准备模板：1 背景 ----------
  console.log('\n[1] 建模板并上传背景图');
  const tplRes = await j('/api/templates', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: '回归测试模板 · ' + Date.now(),
      prompt: '保留背景参考图中的人物与场景，把服装换成产品参考图里的商品',
      negativePrompt: 'watermark',
    }),
  });
  const tplId = tplRes.data.id;
  console.log('  模板 →', tplId);

  const bgAsset = await upload('bg.png', BG, { role: 'ref', refRole: 'bg' });
  console.log('  背景图 1 张');

  // 绑定到模板
  const bind = await j(`/api/templates/${tplId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      bgAssetIds: [bgAsset.id],
    }),
  });
  check(bind.status === 200, '绑定背景图到模板成功');

  const tpl = (await j(`/api/templates/${tplId}`)).data;
  const tplRefs = tpl.refAssets ?? [];
  check(
    tplRefs.filter((r) => (r.refRole ?? 'bg') === 'bg').length === 1,
    '模板里背景图 1 张',
  );
  check(
    tplRefs.filter((r) => r.refRole === 'pose').length === 0,
    '模板里没有姿势参考图',
  );

  // ---------- 上传产品图 ----------
  console.log('\n[2] 上传产品图');
  const productAssets = [];
  for (const [i, color] of PRODUCTS.entries()) {
    productAssets.push(await upload(`product-${i}.png`, color, { role: 'product' }));
  }
  console.log('  产品图', productAssets.length, '张');

  const providers = (await j('/api/providers')).data;
  const prov = (providers ?? []).find((p) => p.protocol === 'mock');
  check(Boolean(prov), '找到 mock 供应商');

  // ---------- 路径 A：带背景图，生成 4 张 ----------
  console.log('\n[3] 路径 A：带背景图，生成 4 张');
  const createdA = await j('/api/jobs', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      providerId: prov.id,
      templateId: tplId,
      name: '回归测试 A',
      count: 4,
      assetIds: productAssets.map((a) => a.id),
    }),
  });
  const jobA = createdA.data.id;
  const doneA = await waitJob(jobA);
  check(doneA?.status === 'succeeded', `任务 A 完成（${doneA?.status}）`);

  const gensA = await generations(jobA);
  // 白底产品图环节会额外产生 2 次调用（每张产品图转一次），出图 4 次
  check(
    gensA.length === 4,
    `A 记录了 ${gensA.length} 次成片模型调用（期望 4）`,
  );

  // 白底产品图确实被生成并落库
  const ghostsA = await assetsByRole(jobA, 'ghost');
  check(
    ghostsA.length === 2,
    `A 生成了 ${ghostsA.length} 张白底产品图（期望 2，对应 2 张产品图）`,
  );
  check(
    ghostsA.every((g) => g.url && g.url.includes('/api/files/ghost/')),
    'A 的白底产品图已保存到 ghost 目录',
  );

  gensA.forEach((g, i) => {
    // 参考图顺序：背景 → 白底产品图
    // 背景图排第 1，因为模型会把数组第 1 张当作「画面主体」来锚定 ——
    // 也就是背景图里的人就是成片里的人，只换服装。
    const bgOk = g.refs[0] === bgAsset.url;
    // 第 2 张必须是白底产品图（ghost），不是原始产品图
    const ghostOk =
      g.refs.length === 2 && ghostsA.some((gh) => gh.url === g.refs[1]);
    check(
      bgOk && ghostOk,
      `A 第 ${i + 1} 张 refs = [背景, 白底产品图]（实际 ${g.refs.length} 张）`,
    );
    check(
      !g.refs.includes(productAssets[0].url) && !g.refs.includes(productAssets[1].url),
      `A 第 ${i + 1} 张没有把原始产品图传给模型`,
    );
    // 参考图清单编号与实际顺序一致
    check(
      g.prompt.includes('第 1 张：背景参考图') &&
        g.prompt.includes('第 2 张：产品参考图'),
      `A 第 ${i + 1} 张提示词的参考图清单编号与实际顺序一致`,
    );
    // 换装语义：保留背景人物，只换服装
    check(
      g.prompt.includes('保留图中人物的身份、姿态、动作'),
      `A 第 ${i + 1} 张提示词要求保留背景图的人物`,
    );
    check(
      g.prompt.includes('只把人物身上的服装替换成第 2 张里的商品'),
      `A 第 ${i + 1} 张提示词要求只替换服装`,
    );
    check(
      g.prompt.includes('不得替换、不得重新设计、不得臆造细节'),
      `A 第 ${i + 1} 张提示词含产品保真约束`,
    );
    // 「参考图」消歧
    check(
      g.prompt.includes('默认指产品参考图'),
      `A 第 ${i + 1} 张提示词消歧了「参考图」`,
    );
    // 固定负面词必须带上「第三只手」这类身体拼错的约束
    check(
      g.negative.includes('third hand') &&
        g.negative.includes('two garments worn at once'),
      `A 第 ${i + 1} 张负面词含第三只手/双服装约束`,
    );
  });

  // ---------- 路径 B：模板不带背景图 ----------
  console.log('\n[4] 路径 B：模板不带背景图，生成 3 张');
  const tplB = await j('/api/templates', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: '回归测试模板B · ' + Date.now(),
      prompt: '在空场景中生成一位模特，穿着产品参考图里的商品',
      negativePrompt: 'watermark',
    }),
  });
  const tplBId = tplB.data.id;

  const createdB = await j('/api/jobs', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      providerId: prov.id,
      templateId: tplBId,
      name: '回归测试 B',
      count: 3,
      assetIds: productAssets.map((a) => a.id),
    }),
  });
  const jobB = createdB.data.id;
  const doneB = await waitJob(jobB);
  check(doneB?.status === 'succeeded', `任务 B 完成（${doneB?.status}）`);

  const gensB = await generations(jobB);
  check(gensB.length === 3, `B 记录了 ${gensB.length} 次成片模型调用（期望 3）`);

  const ghostsB = await assetsByRole(jobB, 'ghost');
  check(
    ghostsB.length === 2,
    `B 生成了 ${ghostsB.length} 张白底产品图（期望 2）`,
  );
  check(
    gensB.every((g) => g.refs.length === 1),
    'B 每张成片只带 1 张参考图（没有背景图时只传白底产品图）',
  );
  check(
    gensB.every((g) => ghostsB.some((gh) => gh.url === g.refs[0])),
    'B 每张成片都带了白底产品图',
  );
  check(
    gensB.every((g) => g.prompt.includes('第 1 张：产品参考图')),
    'B 的提示词清单里产品图编号为第 1 张',
  );

  // ---------- 路径 C：姿势池轮换 ----------
  console.log('\n[5] 路径 C：姿势池轮换，生成 3 张');
  const createdC = await j('/api/jobs', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      providerId: prov.id,
      templateId: tplId,
      name: '回归测试 C · 姿势池',
      count: 3,
      poseMode: 'pose',
      assetIds: productAssets.map((a) => a.id),
    }),
  });
  const jobC = createdC.data.id;
  const doneC = await waitJob(jobC);
  check(doneC?.status === 'succeeded', `任务 C 完成（${doneC?.status}）`);

  const gensC = await generations(jobC);
  check(gensC.length === 3, `C 记录了 ${gensC.length} 次成片模型调用（期望 3）`);

  gensC.forEach((g, i) => {
    check(
      g.prompt.includes('【本张姿态】'),
      `C 第 ${i + 1} 张提示词含「本张姿态」段`,
    );
    check(
      g.prompt.includes('身体姿态按「本张姿态」执行'),
      `C 第 ${i + 1} 张背景图职责改为「姿态按本张姿态执行」`,
    );
    check(
      !g.prompt.includes('保留图中人物的身份、姿态、动作、身体朝向'),
      `C 第 ${i + 1} 张不再锁死姿态 / 动作 / 身体朝向`,
    );
    check(
      g.prompt.includes('脸、五官、发型、肤色、体型'),
      `C 第 ${i + 1} 张锁死了人物身份`,
    );
    check(
      g.prompt.includes('身份与行为方式（脸怎么挡、手机举在哪、在做什么）照原样'),
      `C 第 ${i + 1} 张划清了「照原样」的边界，化解与模板文案的冲突`,
    );
    check(
      g.prompt.includes('不得替换、不得重新设计、不得臆造细节'),
      `C 第 ${i + 1} 张仍含产品保真约束`,
    );
  });

  // 姿势分配：前 3 张应互不重复（轮换池正好 3 档）
  const poseBodies = gensC.map((g) => {
    const m = g.prompt.match(/【本张姿态】([\s\S]*?)(?:\n\n|$)/);
    return m ? m[1].trim() : '';
  });
  check(
    new Set(poseBodies).size === poseBodies.length,
    'C 的 3 张姿势互不重复',
  );

  // ---------- 清理 ----------
  await j(`/api/templates/${tplId}`, { method: 'DELETE' });
  await j(`/api/templates/${tplBId}`, { method: 'DELETE' });
  for (const id of [jobA, jobB, jobC]) {
    await prisma.job.delete({ where: { id } }).catch(() => undefined);
  }
  await prisma.$disconnect();

  console.log(
    failures.length === 0
      ? '\nREGRESSION OK'
      : `\nREGRESSION FAILED（${failures.length} 项）\n${failures.join('\n')}`,
  );
  process.exit(failures.length === 0 ? 0 : 1);
};

main().catch((e) => {
  console.error('REGRESSION ERROR', e);
  process.exit(1);
});
