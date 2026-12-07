'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button, Card, Form, Input, Space } from 'antd';
import { apiPost } from '@/lib/client';
import ImageUploader, { type UploadedAsset } from '@/components/ImageUploader';
import { splitRefs, pickBg } from '@/lib/refRoles';
import { buildImagePrompt } from '@/lib/imagePrompt';

export default function NewTemplatePage() {
  const router = useRouter();
  const [saving, setSaving] = useState(false);
  const [refs, setRefs] = useState<UploadedAsset[]>([]);
  const [prompt, setPrompt] = useState('');

  const { bg, pose } = useMemo(
    () => ({ bg: pickBg(refs), pose: splitRefs(refs).pose }),
    [refs],
  );

  async function onFinish(values: {
    name: string;
    prompt: string;
    negativePrompt: string;
  }) {
    setSaving(true);
    try {
      const created = await apiPost<{ id: string }>('/api/templates', {
        name: values.name,
        prompt: values.prompt ?? '',
        negativePrompt: values.negativePrompt ?? '',
        bgAssetIds: bg.map((r) => r.id),
        poseAssetIds: pose.map((r) => r.id),
      });
      router.push(`/templates/${created.id}`);
    } catch {
      // 失败提示由 client 层统一弹出
    } finally {
      setSaving(false);
    }
  }

  const previewPrompt = useMemo(
    () =>
      buildImagePrompt({
        refs: [
          // 姿势图排第一：模型会把第 1 张参考图当作画面主体来锚定
          ...pose.map((a) => ({ role: 'pose', url: a.url })),
          ...bg.map((a) => ({ role: 'bg', url: a.url })),
          { role: 'product', url: '' },
        ],
        templatePrompt: prompt,
        variantNote: '本张为第 1/1 张。',
      }),
    [bg, pose, prompt],
  );

  return (
    <div className="page">
      <Card title="新建模板">
        <Form layout="vertical" onFinish={onFinish}>
          <Form.Item
            name="name"
            label="模板名称"
            rules={[{ required: true, message: '请填写名称' }]}
          >
            <Input placeholder="例如：韩系女装 · 对镜自拍" />
          </Form.Item>
          <Form.Item name="prompt" label="生图提示词">
            <Input.TextArea
              rows={10}
              placeholder="对镜自拍风格的真实手机照片……"
              onChange={(e) => setPrompt(e.target.value)}
            />
          </Form.Item>
          <Form.Item name="negativePrompt" label="负面词（逗号分隔）">
            <Input.TextArea
              rows={4}
              placeholder="full visible face, watermark, text"
            />
          </Form.Item>
          <Form.Item label="背景图（1 张）">
            <ImageUploader
              role="ref"
              max={1}
              replace
              fields={{ refRole: 'bg' }}
              value={bg}
              onChange={(next) => setRefs([...next, ...pose])}
              hint="生成时只取这张图的背景（场景、光线、色调），不取画面里的人物。再上传一张会直接替换掉当前这张。"
            />
          </Form.Item>
          <Form.Item label="姿势参考图（多张）">
            <ImageUploader
              role="ref"
              fields={{ refRole: 'pose' }}
              value={pose}
              onChange={(next) => setRefs([...bg, ...next])}
              hint="生成时只取这些图的姿势（肢体姿态、构图、取景视角），图里的人脸、背景、原衣物都不会被带进成片。"
            />
          </Form.Item>
          <Form.Item label="最终送入模型的内容">
            <pre className="preview-box">{previewPrompt || '（空）'}</pre>
          </Form.Item>
          <Space>
            <Button type="primary" htmlType="submit" loading={saving}>
              创建
            </Button>
            <Button onClick={() => router.back()}>取消</Button>
          </Space>
        </Form>
      </Card>
    </div>
  );
}
