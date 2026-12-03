'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button, Card, Form, Input, Space } from 'antd';
import { apiPost } from '@/lib/client';
import ImageUploader, { type UploadedAsset } from '@/components/ImageUploader';

export default function NewTemplatePage() {
  const router = useRouter();
  const [saving, setSaving] = useState(false);
  const [refs, setRefs] = useState<UploadedAsset[]>([]);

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
        refAssetIds: refs.map((r) => r.id),
      });
      router.push(`/templates/${created.id}`);
    } catch {
      // 失败提示由 client 层统一弹出
    } finally {
      setSaving(false);
    }
  }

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
            />
          </Form.Item>
          <Form.Item name="negativePrompt" label="负面词（逗号分隔）">
            <Input.TextArea
              rows={4}
              placeholder="full visible face, watermark, text"
            />
          </Form.Item>
          <Form.Item label="模板参考图">
            <ImageUploader
              role="ref"
              value={refs}
              onChange={setRefs}
              hint="参考图在这里上传一次即可；之后每次用该模板生成，参考图都会自动带上，无需重复上传。"
            />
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
