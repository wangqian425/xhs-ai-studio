'use client';

import { useEffect, useMemo, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { Button, Card, Col, Input, Row, Space, Tag } from 'antd';
import { CheckOutlined, DeleteOutlined, StarOutlined } from '@ant-design/icons';
import { apiDelete, apiGet, apiPatch } from '@/lib/client';
import { confirmDanger } from '@/lib/feedback';
import ImageUploader, { type UploadedAsset } from '@/components/ImageUploader';
import { splitRefs, pickBg } from '@/lib/refRoles';
import { buildImagePrompt } from '@/lib/imagePrompt';

type Template = {
  id: string;
  name: string;
  prompt: string;
  negativePrompt: string;
  isSystem: boolean;
  isDefault: boolean;
  refAssets: UploadedAsset[];
};

export default function TemplateEditor() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const [tpl, setTpl] = useState<Template | null>(null);
  const [name, setName] = useState('');
  const [prompt, setPrompt] = useState('');
  const [negative, setNegative] = useState('');
  const [refs, setRefs] = useState<UploadedAsset[]>([]);
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    apiGet<Template>(`/api/templates/${params.id}`)
      .then((t) => {
        setTpl(t);
        setName(t.name);
        setPrompt(t.prompt ?? '');
        setNegative(t.negativePrompt ?? '');
        setRefs(t.refAssets ?? []);
      })
      .catch(() => undefined);
  }, [params.id]);

  // 拆成背景图 / 姿势参考图两组，各自独立渲染
  // 背景图最多 1 张：存量模板可能挂了好几张，这里统一只取第一张
  const { bg, pose } = useMemo(
    () => ({ bg: pickBg(refs), pose: splitRefs(refs).pose }),
    [refs],
  );

  async function save() {
    setSaving(true);
    try {
      const updated = await apiPatch<Template>(`/api/templates/${params.id}`, {
        name,
        prompt,
        negativePrompt: negative,
        bgAssetIds: bg.map((r) => r.id),
        poseAssetIds: pose.map((r) => r.id),
      });
      setTpl(updated);
      setRefs(updated.refAssets ?? refs);
    } catch {
      // 失败提示由 client 层统一弹出
    } finally {
      setSaving(false);
    }
  }

  async function toggleDefault() {
    if (!tpl) return;
    setBusy(true);
    try {
      const updated = await apiPatch<Template>(`/api/templates/${tpl.id}`, {
        isDefault: !tpl.isDefault,
      });
      setTpl(updated);
    } catch {
      // 失败提示由 client 层统一弹出
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!tpl) return;
    const confirmed = await confirmDanger({
      title: `删除模板「${tpl.name}」？`,
      content: (
        <div>
          <p style={{ marginBottom: 6 }}>
            {refs.length > 0
              ? `该模板的 ${refs.length} 张参考图会一并删除。`
              : "该模板没有配置参考图。"}
          </p>
          <p style={{ marginBottom: 0 }}>
            已经生成过的历史记录会保留，但不再关联这个模板。
          </p>
        </div>
      ),
    });
    if (!confirmed) return;

    setBusy(true);
    try {
      await apiDelete(`/api/templates/${tpl.id}`);
      router.push('/templates');
    } catch {
      // 失败提示由 client 层统一弹出
      setBusy(false);
    }
  }

  /**
   * 预览最终送进模型的提示词。
   *
   * 参考图清单按「姿势 → 背景 → 产品」的顺序生成，
   * 与 worker 实际传给模型的顺序一致，所以这里能看出模型会看到什么。
   * 姿势图排第一是关键：模型会把第 1 张当作画面主体来锚定。
   */
  const previewPrompt = useMemo(
    () =>
      buildImagePrompt({
        refs: [
          ...pose.map((a) => ({ role: 'pose', url: a.url })),
          ...bg.map((a) => ({ role: 'bg', url: a.url })),
          { role: 'product', url: '' },
        ],
        templatePrompt: prompt,
        variantNote: '本张为第 1/1 张。',
      }),
    [bg, pose, prompt],
  );

  if (!tpl) return <div className="page">加载中…</div>;

  return (
    <div className="page">
      <Card
        title={
          <Space>
            {tpl.name}
            {tpl.isSystem && <Tag color="blue">系统模板</Tag>}
            {tpl.isDefault && <Tag color="gold">默认模板</Tag>}
          </Space>
        }
        extra={
          <Space>
            <Button onClick={() => router.push('/templates')}>返回列表</Button>
            <Button
              icon={tpl.isDefault ? <CheckOutlined /> : <StarOutlined />}
              loading={busy}
              onClick={toggleDefault}
            >
              {tpl.isDefault ? '取消默认' : '设为默认'}
            </Button>
            {!tpl.isSystem && (
              <Button danger icon={<DeleteOutlined />} loading={busy} onClick={remove}>
                删除模板
              </Button>
            )}
            <Button type="primary" loading={saving} onClick={save}>
              保存
            </Button>
          </Space>
        }
      >
        <Row gutter={16}>
          <Col span={14}>
            <Space direction="vertical" size={12} style={{ width: '100%' }}>
              <Card size="small" title="模板名称">
                <Input value={name} onChange={(e) => setName(e.target.value)} />
              </Card>
              <Card size="small" title="生图提示词">
                <Input.TextArea
                  rows={14}
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                />
              </Card>
              <Card size="small" title="负面词（逗号分隔）">
                <Input.TextArea
                  rows={6}
                  value={negative}
                  onChange={(e) => setNegative(e.target.value)}
                />
              </Card>
            </Space>
          </Col>
          <Col span={10}>
            <Space direction="vertical" size={12} style={{ width: '100%' }}>
              <Card size="small" title="背景图（1 张）">
                <ImageUploader
                  role="ref"
                  templateId={tpl.id}
                  fields={{ refRole: 'bg' }}
                  max={1}
                  replace
                  value={bg}
                  onChange={(next) => {
                    // 背景图只保留 1 张：换图时替换掉旧的
                    setRefs([...next, ...pose]);
                  }}
                  hint="生成时只取这张图的背景（场景、光线、色调），不取画面里的人物。再上传一张会直接替换掉当前这张。"
                />
              </Card>
              <Card size="small" title="姿势参考图（多张）">
                <ImageUploader
                  role="ref"
                  templateId={tpl.id}
                  fields={{ refRole: 'pose' }}
                  value={pose}
                  onChange={(next) => {
                    setRefs([...bg, ...next]);
                  }}
                  hint="生成时只取这些图的姿势（肢体姿态、构图、取景视角），图里的人脸、背景、原衣物都不会被带进成片。用户可以在生成前挑选使用哪几张。"
                />
              </Card>
              <Card size="small" title="最终送入模型的内容">
                <pre className="preview-box">{previewPrompt || '（空）'}</pre>
                {negative && (
                  <>
                    <div className="muted" style={{ marginTop: 10 }}>
                      负面词
                    </div>
                    <pre className="preview-box">{negative}</pre>
                  </>
                )}
                <div className="muted" style={{ marginTop: 10 }}>
                  生成时模型会收到：背景图 {bg.length} 张 + 姿势参考图 {pose.length} 张
                  + 本次上传的产品图。
                  <br />
                  「产品必须来自上传的产品图」这条约束是系统内置的，模板里改不掉、也关不掉。
                </div>
              </Card>
            </Space>
          </Col>
        </Row>
      </Card>
    </div>
  );
}
