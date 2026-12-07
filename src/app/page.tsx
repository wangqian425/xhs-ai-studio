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
import { ASPECT_LABEL, availableAspects, DEFAULT_ASPECT } from '@/lib/aspectRatio';

type Provider = {
  id: string;
  name: string;
  protocol: string;
  model: string;
  enabled: boolean;
  isDefault: boolean;
  hasKey: boolean;
  /// 供应商支持的画幅（成片可选比例）
  aspectRatios?: string[];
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
    const patch: { providerId?: string; templateId?: string; aspectRatio?: string } = {};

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
    // 画幅同理：Select 的 initialValues 在 options 到位前生效会显示空白，
    // 这里等供应商数据到了再回填一次默认画幅。
    const usableProvider =
      providers.find((p) => p.id === patch.providerId) ??
      providers.find((p) => p.enabled) ??
      providers[0];
    const aspects = availableAspects(usableProvider?.aspectRatios);
    patch.aspectRatio = aspects.includes(DEFAULT_ASPECT) ? DEFAULT_ASPECT : aspects[0];
    form.setFieldsValue(patch);
    defaultsFilled.current = true;
  }, [providers, templates, form]);

  // 当前选中的模板 → 它的背景图
  const templateId = Form.useWatch('templateId', form);
  const activeTemplate = useMemo(
    () => templates.find((t) => t.id === templateId) ?? null,
    [templates, templateId],
  );
  const templateBg = useMemo(
    () => splitRefs(activeTemplate?.refAssets ?? []).bg,
    [activeTemplate],
  );

  /**
   * 生成张数跟着产品图数量走。
   *
   * 产品图是「逐张轮换套用」的：第 1 张成片用第 1 张产品图，第 2 张用第 2 张。
   * 所以用户传了 n 张产品图，生成张数就自动等于 n —— 传 2 张只出 1 张的话，
   * 第二张产品图就没有对应的成片，等于白传。
   *
   * 因此下限也锁成 n：不允许生成少于产品图数量的成片。
   * 上限是 12 —— 与产品图上传上限一致；产品图超过上限时会被截断，
   * 多出来的产品图会被轮换复用（每张至少出现一次）。
   */
  const productCount = products.length;
  // 下限 = 产品图数量（每张产品图都要有对应的成片）；
  // 上限固定 12，与产品图上传上限、服务端一致
  const countMin = Math.min(12, Math.max(1, productCount));
  const countMax = 12;

  // 用户手动改过张数之后就听用户的，不再自动覆盖（避免每次上传都把用户的选择冲掉）。
  const userTouchedCount = useRef(false);
  const lastProductCount = useRef(0);
  useEffect(() => {
    const prev = lastProductCount.current;
    lastProductCount.current = productCount;
    if (prev === productCount) return;
    if (userTouchedCount.current) {
      // 用户手动改过 → 只保证不低于产品图数量，不强行改回
      const cur = Number(form.getFieldValue('count')) || countMin;
      if (cur < countMin) form.setFieldsValue({ count: countMin });
      return;
    }
    form.setFieldsValue({ count: countMin });
  }, [productCount, countMin, form]);

  async function submit(values: {
    providerId: string;
    templateId?: string;
    name?: string;
    count: number;
    extraPrompt?: string;
    negativePrompt?: string;
    aspectRatio?: string;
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
        aspectRatio: values.aspectRatio || DEFAULT_ASPECT,
        assetIds: products.map((p) => p.id),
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
    const { bg } = splitRefs(t.refAssets ?? []);
    const parts: string[] = [];
    // 背景图最多 1 张，按实际生效的数量显示
    if (bg.length) parts.push('背景 1');
    return {
      value: t.id,
      label: `${t.name}${t.isDefault ? '（默认）' : ''}${parts.length ? `（${parts.join(' · ')}）` : ''}`,
    };
  });

  /**
   * 画幅选项：按当前供应商声明支持的画幅过滤。
   *
   * 供应商没声明 aspectRatios 时放行全部 —— 与服务端 availableAspects 的行为一致，
   * 避免老配置的用户选不到任何画幅。
   */
  const watchedProviderId = Form.useWatch('providerId', form);
  const aspectOptions = useMemo(() => {
    const supported = providers.find((p) => p.id === watchedProviderId)?.aspectRatios;
    return availableAspects(supported).map((a) => ({
      value: a,
      label: ASPECT_LABEL[a] ?? a,
    }));
  }, [providers, watchedProviderId]);

  return (
    <div className="page">
      <Row gutter={16}>
        <Col span={9}>
          <Card title="新建生成任务" size="small">
            <Form
              form={form}
              layout="vertical"
              onFinish={submit}
              onValuesChange={(changed) => {
                // 用户手动改过张数之后，就不再被产品图数量自动覆盖
                if ('count' in changed) userTouchedCount.current = true;
              }}
              initialValues={{ count: 1, aspectRatio: DEFAULT_ASPECT }}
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
              <Form.Item
                name="count"
                label="生成张数"
                extra={
                  productCount > 0
                    ? `已上传 ${productCount} 张产品图，生成张数自动为 ${countMin} 张（不能少于产品图数量，每张产品图都会出成片）。`
                    : '上传产品图后，生成张数会自动等于产品图数量。'
                }
              >
                <InputNumber min={countMin} max={countMax} style={{ width: '100%' }} />
              </Form.Item>
              <Form.Item
                name="aspectRatio"
                label="成片画幅"
                extra="只影响成片输出比例；上传的背景图与产品图始终按原图尺寸处理，不会被裁剪。"
              >
                <Select options={aspectOptions} />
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
                  onRemove={removeStagedAsset}
                  hint="上传本次要生成的款式图；生成时会先把这些图转成白底产品图（去掉模特和手），再穿到模板背景图的人物身上，成片里的产品严格取自这些图。"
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
