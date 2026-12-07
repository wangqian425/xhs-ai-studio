import { prisma } from '@/lib/db';
import { ok, fail } from '@/lib/api';
import { saveImage } from '@/lib/storage';
import { requireUser } from '@/lib/auth';

export const runtime = 'nodejs';

/**
 * 上传素材。
 *   role=ref     模板参考图（可带 templateId 直接绑定到模板）
 *   role=product 生成任务用的产品图（不绑定模板）
 *
 * 参考图还可以用 refRole 细分职责（与 role 正交）：
 *   refRole=bg    背景图：生成时只取它的背景
 *   refRole=pose  姿势参考图：生成时只取它的姿势
 * 缺省按 bg 处理（存量参考图全部归为背景图）。
 */
export async function POST(req: Request) {
  const user = await requireUser();
  if (!user) return fail('请先登录', 401);

  const form = await req.formData();
  const files = form.getAll('file').filter((f): f is File => f instanceof File);
  if (files.length === 0) return fail('没有收到文件，请重新选择图片', 400);

  const roleRaw = String(form.get('role') ?? 'ref');
  const role = roleRaw === 'product' ? 'product' : 'ref';
  const templateIdRaw = String(form.get('templateId') ?? '').trim();

  const refRoleRaw = String(form.get('refRole') ?? 'bg').trim();
  const refRole = refRoleRaw === 'pose' ? 'pose' : 'bg';

  // 只有绑定模板的参考图才写 templateId
  let templateId: string | undefined;
  if (role === 'ref' && templateIdRaw) {
    const tpl = await prisma.template.findUnique({ where: { id: templateIdRaw } });
    if (!tpl) return fail('模板不存在或已被删除，请刷新页面后重试', 404);
    templateId = tpl.id;
  }

  const created = [];
  for (const file of files) {
    const buf = Buffer.from(await file.arrayBuffer());
    if (buf.length > 20 * 1024 * 1024) {
      return fail(`文件过大（超过 20MB）：${file.name}`, 400);
    }
    try {
      // 不裁剪：保留原图比例，只限制最大边长。
      // 背景图与产品图是喂给模型的原始素材，裁掉的都是信息。
      const saved = await saveImage(buf, {
        prefix: role === 'product' ? 'product' : 'ref',
        aspect: null,
      });
      const asset = await prisma.asset.create({
        data: {
          url: saved.url,
          thumbUrl: saved.thumbUrl,
          width: saved.width,
          height: saved.height,
          hash: saved.hash,
          role,
          refRole,
          templateId,
          sourceName: file.name,
        },
      });
      created.push(asset);
    } catch (err) {
      return fail(
        `图片处理失败（${file.name}）：${err instanceof Error ? err.message : '格式无法识别，请换 PNG/JPG/WebP'}`,
        400,
      );
    }
  }

  return ok({ assets: created }, `已上传 ${created.length} 张图片`);
}
