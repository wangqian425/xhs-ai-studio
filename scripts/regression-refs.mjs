// 验证：模板参考图上传 → 绑定模板 → 生成时只传产品图 → worker 自动带上模板参考图
const BASE = process.env.BASE_URL ?? 'http://localhost:3000';

async function j(path, init) {
  const res = await fetch(BASE + path, init);
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = text.slice(0, 300);
  }
  return { status: res.status, data };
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

const main = async () => {
  const { default: sharp } = await import('sharp');
  void sharp;

  // 1. 建模板
  const tplRes = await j('/api/templates', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: '回归测试模板 · ' + Date.now(),
      prompt: '对镜自拍风格，参考图里的场景与色调',
      negativePrompt: 'watermark',
    }),
  });
  console.log('1. 建模板 →', tplRes.status, tplRes.data.id);
  const tplId = tplRes.data.id;

  // 2. 上传 2 张参考图并绑定到模板
  for (const [i, color] of [[{ r: 200, g: 150, b: 150 }], [{ r: 150, g: 200, b: 150 }]].entries()) {
    const form = new FormData();
    form.append('file', new Blob([await makeImage(color[0])], { type: 'image/png' }), `ref-${i}.png`);
    form.append('role', 'ref');
    form.append('templateId', tplId);
    const up = await j('/api/uploads', { method: 'POST', body: form });
    console.log('2. 上传参考图 →', up.status, `${up.data.assets?.length} 张`);
  }

  // 3. 校验模板确实挂上了参考图
  const tpl = await j(`/api/templates/${tplId}`);
  console.log('3. 模板参考图数量 →', tpl.data.refAssets?.length, '（期望 2）');

  // 4. 上传产品图（不绑定模板）
  const prodForm = new FormData();
  prodForm.append('file', new Blob([await makeImage({ r: 180, g: 180, b: 220 })], { type: 'image/png' }), 'product.png');
  prodForm.append('role', 'product');
  const prod = await j('/api/uploads', { method: 'POST', body: prodForm });
  console.log('4. 上传产品图 →', prod.status, `${prod.data.assets?.length} 张`);
  const productIds = (prod.data.assets ?? []).map((a) => a.id);

  // 5. 用模板创建任务，只传产品图
  const providers = await j('/api/providers');
  const prov = (providers.data ?? []).find((p) => p.protocol === 'mock');
  const created = await j('/api/jobs', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      providerId: prov.id,
      templateId: tplId,
      name: '回归测试任务',
      count: 1,
      assetIds: productIds,
    }),
  });
  console.log('5. 创建任务 →', created.status, created.data.id);
  const jobId = created.data.id;

  // 6. 等 worker 跑完
  let job = null;
  for (let i = 0; i < 30; i++) {
    await sleep(2000);
    job = (await j(`/api/jobs/${jobId}`)).data;
    if (job.status === 'succeeded' || job.status === 'failed') break;
  }
  console.log('6. 任务状态 →', job.status, job.error?.message ?? '');

  // 7. 检查 worker 实际发出去的 refs：应该是 模板参考图 2 张 + 产品图 1 张 = 3 张
  const { PrismaClient } = await import('@prisma/client');
  const prisma = new PrismaClient();
  const gens = await prisma.generation.findMany({
    where: { jobId },
    orderBy: { createdAt: 'asc' },
  });
  const refs = gens[0]?.requestJson?.refs ?? [];
  console.log('7. 送入模型的参考图 →', refs.length, '张（期望 3 = 2 模板 + 1 产品）');
  console.log('   明细:', refs.map((u) => String(u).split('/').slice(-1)[0]).join(' | '));

  // 8. 清理
  await j(`/api/templates/${tplId}`, { method: 'DELETE' });
  await prisma.job.delete({ where: { id: jobId } }).catch(() => undefined);
  await prisma.$disconnect();

  const ok = job.status === 'succeeded' && refs.length === 3;
  console.log(ok ? '\nREGRESSION OK' : '\nREGRESSION FAILED');
  process.exit(ok ? 0 : 1);
};

main().catch((e) => {
  console.error('REGRESSION ERROR', e);
  process.exit(1);
});
