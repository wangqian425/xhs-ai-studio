'use client';

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Button, Spin } from "antd";
import { apiGet } from "@/lib/client";
import TemplateTable, { type TemplateRow } from "@/components/TemplateTable";
import { splitRefs } from "@/lib/refRoles";

/** GET /api/templates 返回的原始模板行（含 refAssets 数组） */
type TemplateDto = {
  id: string;
  name: string;
  prompt: string;
  negativePrompt: string;
  isSystem: boolean;
  isDefault: boolean;
  updatedAt: string;
  refAssets?: { id: string; refRole?: string | null }[];
};

export default function TemplatesPage() {
  const [templates, setTemplates] = useState<TemplateRow[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      const rows = await apiGet<TemplateDto[]>("/api/templates");
      setTemplates(
        rows.map((r) => {
          const refs = r.refAssets ?? [];
          // 背景图最多 1 张：存量模板可能挂了好几张，这里按实际生效的数量显示
          const { bg, pose } = splitRefs(refs);
          return {
            id: r.id,
            name: r.name,
            prompt: r.prompt,
            negativePrompt: r.negativePrompt,
            isSystem: r.isSystem,
            isDefault: r.isDefault,
            updatedAt: r.updatedAt,
            bgCount: Math.min(bg.length, 1),
            poseCount: pose.length,
          };
        }),
      );
    } catch {
      // 失败提示由 client 层统一弹出
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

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
              模板 = 一段生图提示词 + 一段负面词 + 背景图（1 张）+ 姿势参考图（多张）；
              工作台创建任务时可直接选用。设为默认后，工作台会自动选中它。
            </div>
          </div>
          <Link href="/templates/new">
            <Button type="primary">新建模板</Button>
          </Link>
        </div>

        {loading ? (
          <div style={{ textAlign: "center", padding: 40 }}>
            <Spin />
          </div>
        ) : (
          <TemplateTable templates={templates} onChanged={load} />
        )}
      </div>
    </div>
  );
}
