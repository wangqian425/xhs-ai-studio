// 回归验证：模板参考图按职责拆分（背景图 / 姿势参考图）
//   → 生成时背景只取背景、姿势逐张轮换、产品逐张轮换
//   → 参考图传入顺序为「姿势 → 背景 → 产品」（姿势图占第 1 张主体锚点）
//   → 提示词里带「参考图清单」和「产品必须来自上传图」的硬性约束
//
// 覆盖两条路径：
//   A. 用户勾选了姿势图  → 按勾选顺序轮换
//   B. 用户没勾选姿势图  → 在全部姿势中随机分配（同一批内不重复）
const BASE = process.env.BASE_URL ?? 'http://localhost:3000';

/**
 * 所有接口统一返回信封 { code, msg, data }。
 * 这里把 data 拆出来，失败时把 msg 一并带出来，方便排查。
 */
async function j(path, init) {
  const res = await fetch(BASE + path, init);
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
  for (let i = 0; i < 40; i++) {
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

const BG = { r: 30, g: 90, b: 160 };
const POSES = [
  { r: 200, g: 60, b: 60 },
  { r: 60, g: 200, b: 60 },
  { r: 60, g: 60, b: 200 },
];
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

  // ---------- 准备模板：1 背景 + 3 姿势 ----------
  console.log('\n[1] 建模板并上传参考图');
  const tplRes = await j('/api/templates', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: '回归测试模板 · ' + Date.now(),
      prompt: '对镜自拍风格，参考图里的场景与色调',
      negativePrompt: 'watermark',
    }),
  });
  const tplId = tplRes.data.id;
  console.log('  模板 →', tplId);

  const bgAsset = await upload('bg.png', BG, { role: 'ref', refRole: 'bg' });
  const poseAssets = [];
  for (const [i, color] of POSES.entries()) {
    poseAssets.push(await upload(`pose-${i}.png`, color, { role: 'ref', refRole: 'pose' }));
  }
  console.log('  背景图 1 张，姿势图', poseAssets.length, '张');

  // 绑定到模板
  const bind = await j(`/api/templates/${tplId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      bgAssetIds: [bgAsset.id],
      poseAssetIds: poseAssets.map((a) => a.id),
    }),
  });
  check(bind.status === 200, '绑定参考图到模板成功');

  const tpl = (await j(`/api/templates/${tplId}`)).data;
  const tplRefs = tpl.refAssets ?? [];
  check(
    tplRefs.filter((r) => r.refRole === 'pose').length === 3,
    '模板里姿势参考图 3 张',
  );
  check(
    tplRefs.filter((r) => (r.refRole ?? 'bg') === 'bg').length === 1,
    '模板里背景图 1 张',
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

  // ---------- 路径 A：勾选姿势图 ----------
  console.log('\n[3] 路径 A：勾选 2 张姿势图，生成 4 张');
  const createdA = await j('/api/jobs', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      providerId: prov.id,
      templateId: tplId,
      name: '回归测试 A',
      count: 4,
      assetIds: productAssets.map((a) => a.id),
      // 只勾前两张姿势
      poseAssetIds: [poseAssets[0].id, poseAssets[1].id],
    }),
  });
  const jobA = createdA.data.id;
  const doneA = await waitJob(jobA);
  check(doneA?.status === 'succeeded', `任务 A 完成（${doneA?.status}）`);

  const gensA = await generations(jobA);
  check(gensA.length === 4, `A 记录了 ${gensA.length} 次模型调用（期望 4）`);

  gensA.forEach((g, i) => {
    // 参考图顺序：姿势 → 背景 → 产品
    // 姿势图必须排第 1，因为模型会把数组第 1 张当作「画面主体」来锚定。
    // 如果背景图排第 1（且背景图里有人），模型会连人带姿势整张搬过来。
    const expectPose = poseAssets[i % 2].url;
    const expectProduct = productAssets[i % 2].url;
    const poseOk = g.refs[0] === expectPose;
    const bgOk = g.refs[1] === bgAsset.url;
    const prodOk = g.refs[2] === expectProduct;
    check(
      poseOk && bgOk && prodOk,
      `A 第 ${i + 1} 张 refs = [姿势${i % 2 + 1}, 背景, 产品${i % 2 + 1}]（实际 ${g.refs.length} 张）`,
    );
    check(
      g.prompt.includes('产品必须与第 3 张完全一致'),
      `A 第 ${i + 1} 张提示词含产品保真约束`,
    );
    check(
      g.prompt.includes('第 1 张：姿势参考图') &&
        g.prompt.includes('第 2 张：背景参考图') &&
        g.prompt.includes('第 3 张：产品参考图'),
      `A 第 ${i + 1} 张提示词的参考图清单编号与实际顺序一致`,
    );
    // 姿势锚定：模型必须被明确告知「谁是主体、姿势照谁」
    check(
      g.prompt.includes('是画面主体') &&
        g.prompt.includes('必须与第 1 张完全一致'),
      `A 第 ${i + 1} 张提示词锚定了姿势参考图为主体`,
    );
    // 背景图人物禁入：防止背景图里的人被一起搬过来
    check(
      g.prompt.includes('图中的人物、手部、动作与脸部一律不得出现在成片中'),
      `A 第 ${i + 1} 张提示词禁止背景图人物出现`,
    );
    // 「参考图」消歧
    check(
      g.prompt.includes('默认指产品参考图'),
      `A 第 ${i + 1} 张提示词消歧了「参考图」`,
    );
    // 固定负面词必须带上「背景人物/姿势抄背景」这两条
    check(
      g.negative.includes('background person in output') &&
        g.negative.includes('pose copied from background reference'),
      `A 第 ${i + 1} 张负面词含背景人物/姿势约束`,
    );
  });

  // ---------- 路径 B：不勾选姿势图 ----------
  console.log('\n[4] 路径 B：不勾选姿势图，生成 3 张');
  const createdB = await j('/api/jobs', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      providerId: prov.id,
      templateId: tplId,
      name: '回归测试 B',
      count: 3,
      assetIds: productAssets.map((a) => a.id),
      poseAssetIds: [],
    }),
  });
  const jobB = createdB.data.id;
  const doneB = await waitJob(jobB);
  check(doneB?.status === 'succeeded', `任务 B 完成（${doneB?.status}）`);

  const gensB = await generations(jobB);
  check(gensB.length === 3, `B 记录了 ${gensB.length} 次模型调用（期望 3）`);

  const poseUrlsB = gensB.map((g) => g.refs[0]);
  check(
    poseUrlsB.every((u) => poseAssets.some((p) => p.url === u)),
    'B 每张成片的姿势都来自模板的 3 张姿势图',
  );
  check(
    new Set(poseUrlsB).size === 3,
    `B 的 3 张成片用了 3 个不同姿势（实际 ${new Set(poseUrlsB).size} 个）`,
  );
  check(
    gensB.every((g) => g.refs[1] === bgAsset.url),
    'B 每张成片都带了背景图',
  );
  check(
    gensB.every((g) => g.refs[2] === productAssets[0].url || g.refs[2] === productAssets[1].url),
    'B 每张成片都带了产品图',
  );

  // ---------- 清理 ----------
  await j(`/api/templates/${tplId}`, { method: 'DELETE' });
  for (const id of [jobA, jobB]) {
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
