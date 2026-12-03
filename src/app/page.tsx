'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  Button,
  Card,
  Col,
  Empty,
  Form,
  Image,
  Input,
  InputNumber,
  Row,
  Select,
  Space,
  Spin,
  Tag,
} from 'antd';
import { CopyOutlined, DownloadOutlined } from '@ant-design/icons';
import { apiGet, apiPost } from '@/lib/client';
import { copyWithToast } from '@/lib/feedback';
import { downloadAssetsAsZip } from '@/lib/imageActions';
import { hasRunningJob, usePolling } from '@/lib/usePolling';
import ImageUploader, { type UploadedAsset } from '@/components/ImageUploader';
import AssetImage from '@/components/AssetImage';
import NoteEditor, { formatNote, type NoteData } from '@/components/NoteEditor';

type Provider = {
  id: string;
  name: string;
  protocol: string;
  model: string;
  enabled: boolean;
  isDefault: boolean;
  hasKey: boolean;
};

type Template = {
  id: string;
  name: string;
  prompt: string;
  negativePrompt: string;
  isDefault: boolean;
  refAssets: UploadedAsset[];
};

type Asset = {
  id: string;
  url: string;
  thumbUrl: string;
  role: string;
  sourceName: string;
};

type Job = {
  id: string;
  name: string;
  status: string;
  error?: { message?: string } | null;
  count: number;
  createdAt: string;
  provider?: { id: string; name: string } | null;
  template?: { id: string; name: string } | null;
  templateName?: string;
  assets: Asset[];
  note: NoteData | null;
};

const STATUS_TAG: Record<string, { color: string; text: string }> = {
  running: { color: 'processing', text: '生成中' },
  succeeded: { color: 'success', text: '已完成' },
  failed: { color: 'error', text: '失败' },
};

export default function WorkbenchPage() {
  const [form] = Form.useForm();
  const [providers, setProviders] = useState<Provider[]>([]);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [products, setProducts] = useState<UploadedAsset[]>([]);
  const [current, setCurrent] = useState<Job | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      const [p, t, j] = await Promise.all([
        apiGet<Provider[]>('/api/providers'),
        apiGet<Template[]>('/api/templates'),
        apiGet<Job[]>('/api/jobs'),
      ]);
      setProviders(p);
      setTemplates(t);
      // 工作台只展示最近一次任务的结果，历史记录去「生成记录」看
      setCurrent((prev) => {
        if (prev) {
          const fresh = j.find((x) => x.id === prev.id);
          if (fresh) return fresh;
        }
        return j[0] ?? null;
      });
    } catch {
      // 失败提示由 client 层统一弹出
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  // 只有存在「生成中」的任务时才继续轮询；
  // 没有待办任务时页面完全安静，标签页切到后台也会自动暂停。
  usePolling(load, { active: hasRunningJob(current ? [current] : []), intervalMs: 4000 });

  // 供应商与模板都是异步加载的，initialValues 只在挂载时生效，
  // 所以这里在数据到位后显式回填一次默认值。
  // 只回填一次：用户手动改过（含清空模板）之后不再覆盖。
  const defaultsFilled = useRef(false);
  useEffect(() => {
    if (defaultsFilled.current) return;
    if (!providers.length && !templates.length) return;
    const patch: { providerId?: string; templateId?: string } = {};

    if (providers.length) {
      const usable =
        providers.find((p) => p.isDefault && p.enabled) ??
        providers.find((p) => p.enabled) ??
        providers[0];
      patch.providerId = usable.id;
    }
    if (templates.length) {
      const preferred = templates.find((t) => t.isDefault);
      if (preferred) patch.templateId = preferred.id;
    }
    form.setFieldsValue(patch);
    defaultsFilled.current = true;
  }, [providers, templates, form]);

  async function submit(values: {
    providerId: string;
    templateId?: string;
    name?: string;
    count: number;
    extraPrompt?: string;
    negativePrompt?: string;
  }) {
    setSubmitting(true);
    try {
      const res = await apiPost<{ id: string }>('/api/jobs', {
        providerId: values.providerId,
        templateId: values.templateId || undefined,
        name: values.name ?? '',
        count: values.count ?? 1,
        extraPrompt: values.extraPrompt ?? '',
        negativePrompt: values.negativePrompt ?? '',
        assetIds: products.map((p) => p.id),
      });
      setProducts([]);
      const detail = await apiGet<Job>(`/api/jobs/${res.id}`);
      setCurrent(detail);
    } catch {
      // 失败提示由 client 层统一弹出
    } finally {
      setSubmitting(false);
    }
  }

  async function copyAll() {
    if (!current?.note) return;
    await copyWithToast(
      formatNote({ title: current.note.title, body: current.note.body, tags: current.note.tags }),
      '全文',
    );
  }

  const outputs = (current?.assets ?? []).filter((a) => a.role === 'output');

  /** 打包下载成片 + 文案 */
  async function downloadZip() {
    if (!current) return;
    const note = current.note
      ? formatNote({
          title: current.note.title,
          body: current.note.body,
          tags: current.note.tags,
        })
      : '';
    await downloadAssetsAsZip(
      outputs,
      `${current.name || '生成结果'}.zip`,
      note ? { filename: '笔记文案.txt', content: note } : undefined,
    );
  }

  const providerOptions = providers.map((p) => ({
    value: p.id,
    label: `${p.name}${p.isDefault ? '（默认）' : ''}${p.enabled ? '' : '（已停用）'}${p.hasKey ? '' : '（未配置 Key）'}`,
  }));

  const templateOptions = templates.map((t) => ({
    value: t.id,
    label: `${t.name}${t.isDefault ? '（默认）' : ''}${t.refAssets?.length ? `（参考图 ${t.refAssets.length} 张）` : ''}`,
  }));

  return (
    <div className="page">
      <Row gutter={16}>
        <Col span={9}>
          <Card title="新建生成任务" size="small">
            <Form
              form={form}
              layout="vertical"
              onFinish={submit}
              initialValues={{ count: 1 }}
            >
              <Form.Item
                name="providerId"
                label="生图供应商"
                extra="默认使用「生图供应商」页面里设为默认的那一个"
                rules={[{ required: true, message: '请选择供应商' }]}
              >
                <Select options={providerOptions} placeholder="选择供应商" />
              </Form.Item>
              <Form.Item
                name="templateId"
                label="模板"
                extra="默认使用「模板」页面里设为默认的那一个；模板自带的参考图会自动带入，无需重复上传"
              >
                <Select
                  allowClear
                  options={templateOptions}
                  placeholder="不选则只用手写提示词"
                />
              </Form.Item>
              <Form.Item name="name" label="任务名称">
                <Input placeholder="例如：秋冬新款 · 3 张背景" />
              </Form.Item>
              <Form.Item name="count" label="生成张数">
                <InputNumber min={1} max={9} />
              </Form.Item>
              <Form.Item name="extraPrompt" label="补充提示词">
                <Input.TextArea
                  rows={3}
                  placeholder="在模板提示词之后追加，例如：背景改成落地窗前"
                />
              </Form.Item>
              <Form.Item name="negativePrompt" label="补充负面词">
                <Input.TextArea rows={2} placeholder="与模板负面词合并" />
              </Form.Item>
              <Form.Item label="产品图（可多张）">
                <ImageUploader
                  role="product"
                  value={products}
                  onChange={setProducts}
                  hint="上传本次要生成的款式图；模板的参考图已在模板里配置，这里只传产品图。"
                />
              </Form.Item>
              <Button
                type="primary"
                htmlType="submit"
                loading={submitting}
                disabled={!providers.some((p) => p.enabled)}
                block
              >
                开始生成
              </Button>
            </Form>
          </Card>
        </Col>

        <Col span={15}>
          {loading ? (
            <Card size="small">
              <div style={{ textAlign: 'center', padding: 40 }}>
                <Spin />
              </div>
            </Card>
          ) : !current ? (
            <Card size="small" title="本次生成结果">
              <Empty description="还没有生成记录，先在左侧创建任务" />
            </Card>
          ) : (
            <Space direction="vertical" size={16} style={{ width: '100%' }}>
              <Card
                size="small"
                title="本次生成结果"
                extra={
                  <Space>
                    <Tag color={STATUS_TAG[current.status]?.color}>
                      {STATUS_TAG[current.status]?.text ?? current.status}
                    </Tag>
                    {current.note && (
                      <Button size="small" type="primary" icon={<CopyOutlined />} onClick={copyAll}>
                        一键复制全文
                      </Button>
                    )}
                    {outputs.length > 0 && (
                      <Button size="small" icon={<DownloadOutlined />} onClick={downloadZip}>
                        打包下载
                      </Button>
                    )}
                    <Link href={`/records/${current.id}`}>
                      <Button size="small">查看详情</Button>
                    </Link>
                  </Space>
                }
              >
                <div className="muted" style={{ marginBottom: 10 }}>
                  {current.name || '未命名生成'} ·{' '}
                  {current.template?.name ?? current.templateName ?? '未用模板'} ·{' '}
                  {current.provider?.name ?? '未知供应商'} ·{' '}
                  {new Date(current.createdAt).toLocaleString('zh-CN')}
                </div>
                {current.error?.message && (
                  <div style={{ color: '#cf1322', marginBottom: 10 }}>{current.error.message}</div>
                )}
                {outputs.length === 0 ? (
                  <Empty description={current.status === 'running' ? '生成中，请稍候…' : '还没有成片'} />
                ) : (
                  <Image.PreviewGroup>
                    <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                      {outputs.map((a) => (
                        <AssetImage key={a.id} asset={a} size={96} />
                      ))}
                    </div>
                  </Image.PreviewGroup>
                )}
              </Card>

              {current.note ? (
                <NoteEditor note={current.note} onSaved={() => load()} />
              ) : (
                <Card size="small" title="笔记文案">
                  <Empty description={current.status === 'running' ? '文案生成中…' : '该任务还没有生成笔记'} />
                </Card>
              )}
            </Space>
          )}
        </Col>
      </Row>
    </div>
  );
}
