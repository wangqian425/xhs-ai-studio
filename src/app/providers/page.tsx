'use client';

import { useCallback, useEffect, useState } from "react";
import {
  Button,
  Card,
  Form,
  Input,
  InputNumber,
  Modal,
  Select,
  Space,
  Table,
  Tag,
} from "antd";
import { CheckOutlined, StarOutlined } from "@ant-design/icons";
import { apiGet, apiPatch, apiPost } from "@/lib/client";
import { toastWarning } from "@/lib/feedback";

type Provider = {
  id: string;
  name: string;
  kind: string;
  protocol: string;
  baseUrl: string;
  model: string;
  enabled: boolean;
  isDefault: boolean;
  capabilities: {
    multiImage?: boolean;
    maxImages?: number;
    aspectRatios?: string[];
  };
  hasKey: boolean;
  keyMasked: string;
};

export default function ProvidersPage() {
  const [list, setList] = useState<Provider[]>([]);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Provider | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [form] = Form.useForm();

  const load = useCallback(async () => {
    setList(await apiGet<Provider[]>("/api/providers"));
  }, []);

  useEffect(() => {
    load().catch(() => undefined);
  }, [load]);

  async function probe(id: string) {
    try {
      const res = await apiPost<{
        ok: boolean;
        message?: string;
        error?: string;
        detail?: string;
        fix?: string;
      }>(`/api/providers/${id}/probe`);
      if (res.ok) {
        // 成功提示已由 client 层弹出
      } else {
        toastWarning(`${res.error ?? "探测失败"}｜${res.fix ?? ""}`);
      }
    } catch {
      // 失败提示由 client 层统一弹出
    }
  }

  async function toggleDefault(row: Provider) {
    setBusyId(row.id);
    try {
      await apiPatch(`/api/providers/${row.id}`, { isDefault: !row.isDefault });
      await load();
    } catch {
      // 失败提示由 client 层统一弹出
    } finally {
      setBusyId(null);
    }
  }

  async function saveProvider() {
    const values = await form.validateFields();
    const capabilities = {
      multiImage: values.multiImage ?? true,
      maxImages: values.maxImages ?? 4,
      aspectRatios: values.aspectRatios ?? ["3:4", "1:1"],
      supportsMask: false,
      supportsEdit: true,
      supportsStrength: false,
      supportsSeed: false,
    };
    try {
      if (editing) {
        await apiPatch(`/api/providers/${editing.id}`, {
          ...values,
          capabilities,
        });
      } else {
        await apiPost("/api/providers", { ...values, capabilities });
      }
      setOpen(false);
      setEditing(null);
      form.resetFields();
      await load();
    } catch {
      // 失败提示由 client 层统一弹出
    }
  }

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
            <h2 style={{ margin: 0 }}>生图供应商</h2>
            <div className="muted">
              内置参考图 + 自己的 Key；Key 加密存储，前端只回显末几位。
              设为默认后，工作台会自动选中它，不用每次再选一次。
            </div>
          </div>
          <Button
            type="primary"
            onClick={() => {
              setEditing(null);
              form.resetFields();
              form.setFieldsValue({
                protocol: "openai-image",
                multiImage: true,
                maxImages: 4,
                aspectRatios: ["3:4", "1:1"],
              });
              setOpen(true);
            }}
          >
            添加供应商
          </Button>
        </div>

        <Table
          rowKey="id"
          dataSource={list}
          pagination={false}
          columns={[
            {
              title: "名称",
              dataIndex: "name",
              render: (v: string, row: Provider) => (
                <Space size={6}>
                  <span>{v}</span>
                  {row.isDefault && <Tag color="gold">默认</Tag>}
                  {!row.enabled && <Tag color="red">已停用</Tag>}
                </Space>
              ),
            },
            {
              title: "协议",
              dataIndex: "protocol",
              render: (v: string) => <Tag>{v}</Tag>,
            },
            { title: "模型", dataIndex: "model" },
            {
              title: "BaseURL",
              dataIndex: "baseUrl",
              render: (v: string) => <span className="muted">{v}</span>,
            },
            {
              title: "Key",
              dataIndex: "hasKey",
              render: (_: boolean, row: Provider) =>
                row.hasKey ? (
                  <Tag color="green">{row.keyMasked}</Tag>
                ) : (
                  <Tag color="red">未配置</Tag>
                ),
            },
            {
              title: "多参考图",
              dataIndex: "capabilities",
              render: (c: Provider["capabilities"]) =>
                c?.multiImage ? `最多 ${c.maxImages} 张` : "单图",
            },
            {
              title: "操作",
              key: "op",
              render: (_: unknown, row: Provider) => (
                <Space>
                  <Button size="small" onClick={() => probe(row.id)}>
                    连通测试
                  </Button>
                  <Button
                    size="small"
                    icon={row.isDefault ? <CheckOutlined /> : <StarOutlined />}
                    loading={busyId === row.id}
                    disabled={!row.enabled && !row.isDefault}
                    onClick={() => toggleDefault(row)}
                  >
                    {row.isDefault ? "取消默认" : "设为默认"}
                  </Button>
                  <Button
                    size="small"
                    onClick={() => {
                      setEditing(row);
                      form.setFieldsValue({ ...row, apiKey: "" });
                      setOpen(true);
                    }}
                  >
                    编辑
                  </Button>
                </Space>
              ),
            },
          ]}
        />
      </div>

      <Modal
        open={open}
        title={editing ? `编辑：${editing.name}` : "添加供应商"}
        onCancel={() => setOpen(false)}
        onOk={saveProvider}
        okText="保存"
      >
        <Form form={form} layout="vertical">
          <Form.Item name="name" label="名称" rules={[{ required: true }]}>
            <Input placeholder="例如：我的即梦中转" />
          </Form.Item>
          <Form.Item name="protocol" label="协议" rules={[{ required: true }]}>
            <Select
              options={[
                {
                  value: "openai-image",
                  label: "OpenAI 兼容（images/generations + images/edits）",
                },
                { value: "gemini", label: "Google GenAI（Gemini 图像）" },
                { value: "volc", label: "火山方舟（即梦 Seedream）" },
                { value: "custom", label: "自定义 HTTP（自己写请求体模板）" },
              ]}
            />
          </Form.Item>
          <Form.Item
            name="baseUrl"
            label="BaseURL"
            rules={[{ required: true }]}
          >
            <Input placeholder="https://api.openai.com/v1" />
          </Form.Item>
          <Form.Item name="model" label="模型名" rules={[{ required: true }]}>
            <Input placeholder="gpt-image-1" />
          </Form.Item>
          <Form.Item name="apiKey" label="API Key（留空表示不修改）">
            <Input.Password placeholder="sk-..." />
          </Form.Item>
          <Form.Item name="maxImages" label="最多参考图张数">
            <InputNumber min={1} max={10} />
          </Form.Item>
          <Form.Item name="aspectRatios" label="支持画幅（逗号分隔）">
            <Input placeholder="3:4,1:1,4:3" />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
}
