'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button, Card, Form, Input, Space } from 'antd';
import { apiPost } from '@/lib/client';
import ImageUploader, { type UploadedAsset } from '@/components/ImageUploader';
import { pickBg } from '@/lib/refRoles';
import { buildImagePrompt } from '@/lib/imagePrompt';

export default function NewTemplatePage() {
  const router = useRouter();
  const [saving, setSaving] = useState(false);
  const [refs, setRefs] = useState<UploadedAsset[]>([]);
  const [prompt, setPrompt] = useState('');

  const bg = useMemo(() => pickBg(refs), [refs]);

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
      });
      router.push(`/templates/${created.id}`);
    } catch {
      // 失败提示由 client 层统一弹出
    } finally {
      setSaving(false);
    }
  }

  /**
   * 预览最终送进模型的提示词。
   *
   * 参考图清单按「背景 → 产品」的顺序生成，与 worker 实际传给模型的顺序一致。
   * 背景图排第一是关键：模型会把第 1 张当作画面主体来锚定，
   * 也就是「背景图里的人就是成片里的人」，只换服装。
   */
  const previewPrompt = useMemo(
    () =>
      buildImagePrompt({
        refs: [
          ...bg.map((a) => ({ role: 'bg', url: a.url })),
          { role: 'product', url: '' },
        ],
        templatePrompt: prompt,
        variantNote: '本张为第 1/1 张。',
      }),
    [bg, prompt],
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
              onChange={setRefs}
              hint="生成时这张图就是画面主体：保留图中人物、姿态、场景与光线，只把服装换成上传的产品图。再上传一张会直接替换掉当前这张。"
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
