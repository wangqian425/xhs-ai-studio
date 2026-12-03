import Link from "next/link";
import { prisma } from "@/lib/db";
import { Button } from "antd";
import TemplateTable, { type TemplateRow } from "@/components/TemplateTable";

export const dynamic = "force-dynamic";

export default async function TemplatesPage() {
  const rows = await prisma.template.findMany({
    orderBy: [{ isDefault: "desc" }, { isSystem: "desc" }, { createdAt: "asc" }],
    include: { _count: { select: { refAssets: true } } },
  });

  const templates: TemplateRow[] = rows.map((r) => ({
    id: r.id,
    name: r.name,
    prompt: r.prompt,
    negativePrompt: r.negativePrompt,
    isSystem: r.isSystem,
    isDefault: r.isDefault,
    updatedAt: r.updatedAt.toISOString(),
    refCount: r._count.refAssets,
  }));

  return (
    <div className="page">
      <div className="card">
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            marginBottom: 16,
          }}
        >
          <div>
            <h2 style={{ margin: 0 }}>模板</h2>
            <div className="muted">
              模板 = 一段生图提示词 + 一段负面词；工作台创建任务时可直接选用。
              设为默认后，工作台会自动选中它，不用每次再选一次。
            </div>
          </div>
          <Link href="/templates/new">
            <Button type="primary">新建模板</Button>
          </Link>
        </div>

        <TemplateTable templates={templates} />
      </div>
    </div>
  );
}
