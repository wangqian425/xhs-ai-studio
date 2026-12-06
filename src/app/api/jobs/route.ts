import { prisma } from '@/lib/db';
import { ok, fail } from '@/lib/api';
import { enqueueJob } from '@/lib/queue';
import { mergeNegative, mergePrompt } from '@/lib/template';

export async function GET() {
  const jobs = await prisma.job.findMany({
    orderBy: { createdAt: 'desc' },
    take: 50,
    include: {
      note: true,
      provider: { select: { id: true, name: true } },
      template: { select: { id: true, name: true } },
      assets: { where: { role: 'output' } },
    },
  });
  return ok(jobs, `已加载 ${jobs.length} 条生成记录`);
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const providerId = body.providerId ? String(body.providerId) : '';
  if (!providerId) return fail('请选择生图供应商', 400);

  const provider = await prisma.provider.findUnique({ where: { id: providerId } });
  if (!provider || !provider.enabled) {
    return fail('所选供应商不可用，请检查是否启用或已配置 Key', 400);
  }

  let templatePrompt = '';
  let templateNegative = '';
  let templateName = '';
  if (body.templateId) {
    const tpl = await prisma.template.findUnique({ where: { id: String(body.templateId) } });
    if (tpl) {
      templatePrompt = tpl.prompt;
      templateNegative = tpl.negativePrompt;
      // 模板名快照：模板被删除后，历史记录仍能看出当时用的哪个模板
      templateName = tpl.name;
    }
  }

  const prompt = mergePrompt(templatePrompt, body.extraPrompt ? String(body.extraPrompt) : '');
  if (!prompt.trim()) {
    return fail('提示词为空：请选择模板或填写提示词', 400);
  }

  const count = Math.max(1, Math.min(9, Number(body.count ?? 1)));
  // 生成时上传的是「产品图」，与模板自带的参考图分开存放
  const assetIds: string[] = Array.isArray(body.assetIds) ? body.assetIds.map(String) : [];

  // 用户勾选的姿势参考图（模板姿势图的子集）；不勾 = 在全部姿势中随机分配
  const poseAssetIds: string[] = Array.isArray(body.poseAssetIds)
    ? body.poseAssetIds.map(String)
    : [];

  const job = await prisma.job.create({
    data: {
      name: String(body.name ?? '').trim() || '未命名生成',
      templateId: body.templateId ? String(body.templateId) : undefined,
      templateName,
      providerId,
      prompt,
      negative: mergeNegative(templateNegative, body.negativePrompt ? String(body.negativePrompt) : ''),
      extraPrompt: body.extraPrompt ? String(body.extraPrompt) : '',
      poseAssetIds,
      count,
      status: 'running',
    },
  });

  if (assetIds.length) {
    // 产品图是「暂存素材」：上传时行属于用户（jobId 为空），
    // 创建任务时复制一份快照挂到新任务上，原行不动。
    // 这样同一批图可以反复生成，历史任务里也各自留得住自己的产品图。
    //
    // seq 记录上传顺序：worker 按 seq 逐张轮换套用到成片上。
    const staged = await prisma.asset.findMany({
      where: { id: { in: assetIds }, jobId: null },
    });
    // findMany 不保证顺序，这里按入参顺序重排，保证 seq 与用户上传顺序一致
    const byId = new Map(staged.map((a) => [a.id, a]));
    for (const [seq, assetId] of assetIds.entries()) {
      const a = byId.get(assetId);
      if (!a) continue;
      await prisma.asset.create({
        data: {
          url: a.url,
          thumbUrl: a.thumbUrl,
          width: a.width,
          height: a.height,
          hash: a.hash,
          role: 'product',
          seq,
          jobId: job.id,
          sourceName: a.sourceName,
        },
      });
    }
  }

  if (poseAssetIds.length) {
    // 勾选的姿势参考图也留一份快照，记录详情页可以回看本次用的是哪几张。
    // 不勾选时不留快照 —— 那种情况由 worker 在全部姿势里随机分配。
    const poses = await prisma.asset.findMany({
      where: { id: { in: poseAssetIds }, role: 'ref' },
    });
    for (const a of poses) {
      await prisma.asset.create({
        data: {
          url: a.url,
          thumbUrl: a.thumbUrl,
          width: a.width,
          height: a.height,
          hash: a.hash,
          role: 'pose',
          refRole: 'pose',
          jobId: job.id,
          sourceName: a.sourceName,
        },
      });
    }
  }

  await enqueueJob(job.id);

  return ok({ id: job.id }, '任务已提交，生成完成后会显示在右侧');
}
