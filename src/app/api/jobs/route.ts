import { prisma } from '@/lib/db';
import { ok, fail } from '@/lib/api';
import { enqueueJob } from '@/lib/queue';
import { mergeNegative, mergePrompt } from '@/lib/template';
import { currentUser } from '@/lib/auth';
import { capabilitiesOf } from '@/lib/providers/registry';
import { availableAspects, DEFAULT_ASPECT, normalizeAspect } from '@/lib/aspectRatio';

export async function GET() {
  const user = await currentUser();
  if (!user) return fail('请先登录', 401);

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
  const user = await currentUser();
  if (!user) return fail('请先登录', 401);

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

  // 姿态模式：默认姿势池轮换（每张成片换一个身体姿态）。
  // fixed = 固定姿态是历史保留项，仅用于回看旧任务；工作台不再暴露这个选项。
  const poseMode = body.poseMode === 'fixed' ? 'fixed' : 'pose';

  // 成片画幅：白名单校验，非法值退回默认 3:4。
  const aspectRatio = normalizeAspect(body.aspectRatio);
  // 供应商不支持该画幅时退回默认，避免用户选了却生成不出来
  const providerAspects = capabilitiesOf(provider as never).aspectRatios;
  const aspect = availableAspects(providerAspects).includes(aspectRatio)
    ? aspectRatio
    : DEFAULT_ASPECT;

  // 生成时上传的是「产品图」，与模板自带的背景图分开存放
  const assetIds: string[] = Array.isArray(body.assetIds) ? body.assetIds.map(String) : [];

  // 生成张数不能少于产品图数量：产品图是逐张轮换套用的，
  // 成片比产品图少就意味着有几张产品图没有对应的成片，等于白传。
  // 上限 12 —— 与工作台产品图上传上限一致（一张产品图对应一张成片）。
  const requested = Math.max(1, Math.min(12, Number(body.count ?? 1)));
  const count = Math.min(12, Math.max(requested, assetIds.length));

  const job = await prisma.job.create({
    data: {
      name: String(body.name ?? '').trim() || '未命名生成',
      templateId: body.templateId ? String(body.templateId) : undefined,
      templateName,
      providerId,
      prompt,
      negative: mergeNegative(templateNegative, body.negativePrompt ? String(body.negativePrompt) : ''),
      extraPrompt: body.extraPrompt ? String(body.extraPrompt) : '',
      poseMode,
      aspectRatio: aspect,
      // 种子基数：同一任务重试时用它复现同样的姿势分配与 seed 序列。
      // 这里取当前时间戳的散列，避免连续提交的两个任务分到同一套姿势。
      seedBase: Math.floor(Math.random() * 2_147_483_647),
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

  await enqueueJob(job.id);

  return ok({ id: job.id }, '任务已提交，生成完成后会显示在右侧');
}
