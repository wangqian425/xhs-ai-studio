'use client';

import { useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { Button, Card, Col, Input, Row, Space, Tag } from 'antd';
import { CheckOutlined, DeleteOutlined, StarOutlined } from '@ant-design/icons';
import { apiDelete, apiGet, apiPatch } from '@/lib/client';
import { confirmDanger } from '@/lib/feedback';
import ImageUploader, { type UploadedAsset } from '@/components/ImageUploader';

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

  async function save() {
    setSaving(true);
    try {
      const updated = await apiPatch<Template>(`/api/templates/${params.id}`, {
        name,
        prompt,
        negativePrompt: negative,
        refAssetIds: refs.map((r) => r.id),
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
              <Card size="small" title="模板参考图">
                <ImageUploader
                  role="ref"
                  templateId={tpl.id}
                  value={refs}
                  onChange={setRefs}
                  hint="这些图会随模板一起保存，每次用该模板生成时自动作为参考图发送，无需重复上传。"
                />
              </Card>
              <Card size="small" title="最终送入模型的内容">
                <pre className="preview-box">{prompt || '（空）'}</pre>
                {negative && (
                  <>
                    <div className="muted" style={{ marginTop: 10 }}>
                      负面词
                    </div>
                    <pre className="preview-box">{negative}</pre>
                  </>
                )}
                <div className="muted" style={{ marginTop: 10 }}>
                  生成时模型会收到：模板参考图 {refs.length} 张 + 本次上传的产品图。
                </div>
              </Card>
            </Space>
          </Col>
        </Row>
      </Card>
    </div>
  );
}
