'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { Button, Card, Col, Descriptions, Empty, Image, Row, Space, Spin, Tag } from 'antd';
import { ArrowLeftOutlined, CopyOutlined } from '@ant-design/icons';
import { apiGet, apiPost } from '@/lib/client';
import { copyWithToast } from '@/lib/feedback';
import NoteEditor, { formatNote, type NoteData } from '@/components/NoteEditor';

type Asset = {
  id: string;
  url: string;
  thumbUrl: string;
  width: number;
  height: number;
  role: string;
  sourceName: string;
};

type Job = {
  id: string;
  name: string;
  status: string;
  error?: { message?: string } | null;
  count: number;
  prompt: string;
  negative: string;
  createdAt: string;
  provider?: { id: string; name: string; model?: string } | null;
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

export default function RecordDetailPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const [job, setJob] = useState<Job | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      const data = await apiGet<Job>(`/api/jobs/${params.id}`);
      setJob(data);
    } catch {
      setJob(null);
    } finally {
      setLoading(false);
    }
  }, [params.id]);

  useEffect(() => {
    load();
    const timer = setInterval(load, 5000);
    return () => clearInterval(timer);
  }, [load]);

  async function retry() {
    await apiPost(`/api/jobs/${params.id}/retry`);
    load();
  }

  async function copyAll() {
    if (!job?.note) return;
    await copyWithToast(
      formatNote({ title: job.note.title, body: job.note.body, tags: job.note.tags }),
      '全文',
    );
  }

  if (loading) {
    return (
      <div className="page" style={{ textAlign: 'center', padding: 60 }}>
        <Spin />
      </div>
    );
  }

  if (!job) {
    return (
      <div className="page">
        <Empty description="记录不存在或已被删除" />
        <div style={{ textAlign: 'center' }}>
          <Link href="/records">
            <Button icon={<ArrowLeftOutlined />}>返回生成记录</Button>
          </Link>
        </div>
      </div>
    );
  }

  const outputs = job.assets.filter((a) => a.role === 'output');
  const products = job.assets.filter((a) => a.role === 'product');

  return (
    <div className="page">
      <Space style={{ marginBottom: 16 }}>
        <Button icon={<ArrowLeftOutlined />} onClick={() => router.push('/records')}>
          返回生成记录
        </Button>
        <Button onClick={retry}>重新生成</Button>
        {job.note && (
          <Button type="primary" icon={<CopyOutlined />} onClick={copyAll}>
            一键复制全文
          </Button>
        )}
      </Space>

      <Row gutter={16}>
        <Col span={14}>
          <Card
            size="small"
            title={`成片（${outputs.length} 张）`}
            extra={
              job.note && (
                <Button
                  size="small"
                  icon={<CopyOutlined />}
                  onClick={async () => {
                    const urls = outputs.map((a) => a.url).join('\n');
                    await copyWithToast(urls, '图片链接');
                  }}
                >
                  复制图片链接
                </Button>
              )
            }
          >
            {outputs.length === 0 ? (
              <Empty description="还没有生成结果" />
            ) : (
              <Image.PreviewGroup>
                <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                  {outputs.map((a) => (
                    <Image
                      key={a.id}
                      src={a.url}
                      alt={a.sourceName}
                      width={150}
                      style={{ borderRadius: 8, objectFit: 'cover' }}
                    />
                  ))}
                </div>
              </Image.PreviewGroup>
            )}
          </Card>

          {products.length > 0 && (
            <Card size="small" title={`本次使用的产品图（${products.length} 张）`} style={{ marginTop: 16 }}>
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                {products.map((a) => (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    key={a.id}
                    src={a.thumbUrl || a.url}
                    alt={a.sourceName}
                    style={{ width: 96, height: 96, objectFit: 'cover', borderRadius: 6 }}
                  />
                ))}
              </div>
            </Card>
          )}

          <Card size="small" title="任务信息" style={{ marginTop: 16 }}>
            <Descriptions column={1} size="small">
              <Descriptions.Item label="任务名">{job.name || '未命名生成'}</Descriptions.Item>
              <Descriptions.Item label="状态">
                <Tag color={STATUS_TAG[job.status]?.color}>{STATUS_TAG[job.status]?.text ?? job.status}</Tag>
                {job.error?.message && <span style={{ color: '#cf1322' }}> {job.error.message}</span>}
              </Descriptions.Item>
              <Descriptions.Item label="模板">
                {job.template?.name ?? job.templateName ?? '未使用模板'}
              </Descriptions.Item>
              <Descriptions.Item label="供应商">
                {job.provider?.name ?? '未知'}
                {job.provider?.model ? `（${job.provider.model}）` : ''}
              </Descriptions.Item>
              <Descriptions.Item label="创建时间">
                {new Date(job.createdAt).toLocaleString('zh-CN')}
              </Descriptions.Item>
              <Descriptions.Item label="提示词">
                <pre className="preview-box" style={{ maxHeight: 160 }}>
                  {job.prompt}
                </pre>
              </Descriptions.Item>
              {job.negative && (
                <Descriptions.Item label="负面词">
                  <pre className="preview-box" style={{ maxHeight: 120 }}>
                    {job.negative}
                  </pre>
                </Descriptions.Item>
              )}
            </Descriptions>
          </Card>
        </Col>

        <Col span={10}>
          {job.note ? (
            <NoteEditor note={job.note} onSaved={() => load()} />
          ) : (
            <Card size="small" title="笔记文案">
              <Empty description="该任务还没有生成笔记" />
            </Card>
          )}
        </Col>
      </Row>
    </div>
  );
}
