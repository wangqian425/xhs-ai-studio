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

  const job = await prisma.job.create({
    data: {
      name: String(body.name ?? '').trim() || '未命名生成',
      templateId: body.templateId ? String(body.templateId) : undefined,
      templateName,
      providerId,
      prompt,
      negative: mergeNegative(templateNegative, body.negativePrompt ? String(body.negativePrompt) : ''),
      count,
      status: 'running',
    },
  });

  if (assetIds.length) {
    await prisma.asset.updateMany({
      where: { id: { in: assetIds } },
      data: { jobId: job.id, role: 'product', templateId: null },
    });
  }

  await enqueueJob(job.id);

  return ok({ id: job.id }, '任务已提交，生成完成后会显示在右侧');
}
