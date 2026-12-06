'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  Button,
  Card,
  Checkbox,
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
import { apiDelete, apiGet, apiPost } from '@/lib/client';
import { copyWithToast } from '@/lib/feedback';
import { downloadAssetsAsZip } from '@/lib/imageActions';
import { hasRunningJob, usePolling } from '@/lib/usePolling';
import ImageUploader, { type UploadedAsset } from '@/components/ImageUploader';
import AssetImage from '@/components/AssetImage';
import JobErrorView, { type JobError } from '@/components/JobErrorView';
import NoteEditor, { formatNote, type NoteData } from '@/components/NoteEditor';
import { splitRefs } from '@/lib/refRoles';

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
  error?: JobError;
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
  // 用户勾选的姿势参考图（Asset id）；为空 = 在全部姿势中随机分配
  const [posePicked, setPosePicked] = useState<string[]>([]);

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

  /**
   * 恢复暂存的产品图。
   *
   * 上传的产品图是「暂存素材」，服务端会一直留着，
   * 所以刷新页面后左栏不该空掉 —— 把它们取回来继续用。
   */
  useEffect(() => {
    let cancelled = false;
    apiGet<UploadedAsset[]>('/api/assets?role=product')
      .then((staged) => {
        if (cancelled || !staged?.length) return;
        setProducts((prev) => {
          // 已经在列表里的不重复加
          const known = new Set(prev.map((x) => x.id));
          return [...prev, ...staged.filter((x) => !known.has(x.id))];
        });
      })
      .catch(() => {
        // 取不到就算了，不影响主流程
      });
    return () => {
      cancelled = true;
    };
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

  // 当前选中的模板 → 它的背景图与姿势参考图
  const templateId = Form.useWatch('templateId', form);
  const activeTemplate = useMemo(
    () => templates.find((t) => t.id === templateId) ?? null,
    [templates, templateId],
  );
  const { bg: templateBg, pose: templatePose } = useMemo(
    () => splitRefs(activeTemplate?.refAssets ?? []),
    [activeTemplate],
  );

  // 切换模板时，之前勾选的姿势图不再适用，清空
  const lastTemplateId = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (lastTemplateId.current === templateId) return;
    lastTemplateId.current = templateId;
    setPosePicked([]);
  }, [templateId]);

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
        // 不勾选 = 空数组，服务端会按「在全部姿势中随机分配」处理
        poseAssetIds: posePicked,
      });
      // 注意：不清空 products —— 本次上传的产品图保留在左栏，
      // 可以直接改参数再次生成，服务端也已经把它们复制成了新任务的快照。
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

  /**
   * 从上传区移除一张图时，把服务端那条暂存素材记录一并删掉。
   * 只删「还没被任何任务用上」的暂存行；已经生成过任务的产品图
   * 会被任务自己留一份快照，所以这里删的是原始暂存行。
   */
  async function removeStagedAsset(asset: UploadedAsset) {
    try {
      await apiDelete(`/api/assets/${asset.id}`);
    } catch {
      // 删除失败不影响界面（列表已经移除了），提示由 client 层统一弹出
    }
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

  const templateOptions = templates.map((t) => {
    const { bg, pose } = splitRefs(t.refAssets ?? []);
    const parts: string[] = [];
    // 背景图最多 1 张，按实际生效的数量显示
    if (bg.length) parts.push('背景 1');
    if (pose.length) parts.push(`姿势 ${pose.length}`);
    return {
      value: t.id,
      label: `${t.name}${t.isDefault ? '（默认）' : ''}${parts.length ? `（${parts.join(' · ')}）` : ''}`,
    };
  });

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
                extra="默认使用「模板」页面里设为默认的那一个；模板的参考图会自动带入，无需重复上传"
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

              {/* 姿势参考图多选：不勾 = 在全部姿势中随机分配 */}
              {templatePose.length > 0 && (
                <Form.Item label="姿势参考图（可选）">
                  <div className="muted" style={{ marginBottom: 6 }}>
                    勾选本次要用的姿势，生成的每张成片会轮流换一张姿势；
                    不勾选则在模板全部 {templatePose.length} 张姿势里随机分配。
                  </div>
                  <Checkbox.Group
                    value={posePicked}
                    onChange={(v) => setPosePicked(v as string[])}
                    style={{ width: '100%' }}
                  >
                    <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                      {templatePose.map((p) => (
                        <label
                          key={p.id}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: 6,
                            border: '1px solid #f0f0f0',
                            borderRadius: 6,
                            padding: '4px 8px',
                            cursor: 'pointer',
                          }}
                        >
                          <Checkbox value={p.id} />
                          <AssetImage asset={p} size={44} />
                        </label>
                      ))}
                    </div>
                  </Checkbox.Group>
                  {posePicked.length > 0 && (
                    <div className="muted" style={{ marginTop: 6 }}>
                      已选 {posePicked.length} 张。
                      <a onClick={() => setPosePicked([])}>清空</a>
                    </div>
                  )}
                </Form.Item>
              )}

              <Form.Item label="产品图（可多张）">
                <ImageUploader
                  role="product"
                  value={products}
                  onChange={setProducts}
                  onRemove={removeStagedAsset}
                  hint="上传本次要生成的款式图；生成时成片里的产品会严格取自这些图。模板的参考图已在模板里配置，这里只传产品图。"
                />
                {products.length > 0 && (
                  <div className="muted" style={{ marginTop: 6 }}>
                    本次上传的 {products.length} 张图会保留在这里，生成后不会清空，可以直接改参数再次生成。
                    产物会按上传顺序逐张套用：第 1 张成片用第 1 张产品图，第 2 张用第 2 张，以此类推。
                  </div>
                )}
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
                {current.error?.message && <JobErrorView error={current.error} />}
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
                <NoteEditor note={current.note} onSaved={() => load()} canRegenerate />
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
