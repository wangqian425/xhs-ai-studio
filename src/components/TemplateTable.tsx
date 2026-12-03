'use client';

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, Space, Table, Tag } from "antd";
import { CheckOutlined, DeleteOutlined, StarOutlined } from "@ant-design/icons";
import { apiDelete, apiPatch } from "@/lib/client";
import { confirmDanger } from "@/lib/feedback";

export type TemplateRow = {
  id: string;
  name: string;
  prompt: string;
  negativePrompt: string;
  isSystem: boolean;
  isDefault: boolean;
  updatedAt: string;
  refCount: number;
};

export default function TemplateTable({
  templates,
}: {
  templates: TemplateRow[];
}) {
  const router = useRouter();
  const [busyId, setBusyId] = useState<string | null>(null);

  async function setDefault(row: TemplateRow) {
    setBusyId(row.id);
    try {
      await apiPatch(`/api/templates/${row.id}`, { isDefault: !row.isDefault });
      // 列表是服务端渲染的，改完要刷新才能拿到新的默认标记
      router.refresh();
    } catch {
      // 失败提示由 client 层统一弹出
    } finally {
      setBusyId(null);
    }
  }

  async function remove(row: TemplateRow) {
    const confirmed = await confirmDanger({
      title: `删除模板「${row.name}」？`,
      content: (
        <div>
          <p style={{ marginBottom: 6 }}>
            {row.refCount > 0
              ? `该模板的 ${row.refCount} 张参考图会一并删除。`
              : "该模板没有配置参考图。"}
          </p>
          <p style={{ marginBottom: 0 }}>
            已经生成过的历史记录会保留，但不再关联这个模板。
          </p>
        </div>
      ),
    });
    if (!confirmed) return;

    setBusyId(row.id);
    try {
      await apiDelete(`/api/templates/${row.id}`);
      router.refresh();
    } catch {
      // 失败提示由 client 层统一弹出
    } finally {
      setBusyId(null);
    }
  }

  return (
    <Table
      rowKey="id"
      dataSource={templates}
      pagination={false}
      columns={[
        {
          title: "名称",
          dataIndex: "name",
          render: (v: string, row) => (
            <Space size={6}>
              <Link href={`/templates/${row.id}`}>
                <strong>{v}</strong>
              </Link>
              {row.isDefault && <Tag color="gold">默认</Tag>}
            </Space>
          ),
        },
        {
          title: "提示词",
          dataIndex: "prompt",
          render: (v: string) => (
            <span
              className="muted"
              style={{
                display: "inline-block",
                maxWidth: 420,
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              }}
            >
              {v || "（空）"}
            </span>
          ),
        },
        {
          title: "负面词",
          dataIndex: "negativePrompt",
          render: (v: string) => (
            <span className="muted">
              {v ? `${v.split(/[,\n]/).filter(Boolean).length} 个` : "（空）"}
            </span>
          ),
        },
        {
          title: "参考图",
          dataIndex: "refCount",
          render: (v: number) =>
            v > 0 ? <Tag color="green">{v} 张</Tag> : <span className="muted">未配置</span>,
        },
        {
          title: "系统模板",
          dataIndex: "isSystem",
          render: (v: boolean) => (v ? <Tag color="blue">系统</Tag> : "否"),
        },
        {
          title: "更新时间",
          dataIndex: "updatedAt",
          render: (v: string) => new Date(v).toLocaleString("zh-CN"),
        },
        {
          title: "操作",
          key: "op",
          render: (_: unknown, row: TemplateRow) => (
            <Space>
              <Button
                size="small"
                icon={row.isDefault ? <CheckOutlined /> : <StarOutlined />}
                loading={busyId === row.id}
                onClick={() => setDefault(row)}
              >
                {row.isDefault ? "取消默认" : "设为默认"}
              </Button>
              {row.isSystem ? (
                <Button size="small" disabled title="系统模板不能删除">
                  删除
                </Button>
              ) : (
                <Button
                  size="small"
                  danger
                  icon={<DeleteOutlined />}
                  loading={busyId === row.id}
                  onClick={() => remove(row)}
                >
                  删除
                </Button>
              )}
            </Space>
          ),
        },
      ]}
    />
  );
}
