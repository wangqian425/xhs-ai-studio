'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { Button, Card, Col, Descriptions, Empty, Image, Row, Space, Spin, Tag } from 'antd';
import { ArrowLeftOutlined, CopyOutlined, DownloadOutlined } from '@ant-design/icons';
import { apiGet, apiPost } from '@/lib/client';
import { copyWithToast } from '@/lib/feedback';
import { downloadAssetsAsZip, toAbsoluteUrl } from '@/lib/imageActions';
import { usePolling } from '@/lib/usePolling';
import AssetImage from '@/components/AssetImage';
import JobErrorView, { type JobError } from '@/components/JobErrorView';
import NoteEditor, { formatNote, type NoteData } from '@/components/NoteEditor';
import { ASPECT_LABEL } from '@/lib/aspectRatio';

type Asset = {
  id: string;
  url: string;
  thumbUrl: string;
  width: number;
  height: number;
  role: string;
  refRole?: string | null;
  sourceName: string;
};

type Job = {
  id: string;
  name: string;
  status: string;
  error?: JobError;
  count: number;
  prompt: string;
  negative: string;
  /// 姿态模式：fixed = 固定姿态；pose = 姿势池轮换
  poseMode?: string;
  /// 成片画幅
  aspectRatio?: string;
  /// 组装后的完整生图提示词（含硬性约束段与参考图清单）
  imagePrompt?: string;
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
  }, [load]);

  // 只有这条记录还在「生成中」时才继续轮询，完成后自动停下。
  usePolling(load, { active: job?.status === 'running', intervalMs: 5000 });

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

  const outputs = job?.assets.filter((a) => a.role === 'output') ?? [];
  const products = job?.assets.filter((a) => a.role === 'product') ?? [];
  /** 本次用的白底产品图（产品图转白底后的中间产物） */
  const ghosts = job?.assets.filter((a) => a.role === 'ghost') ?? [];

  /** 打包下载成片 + 文案 */
  async function downloadZip() {
    if (!job) return;
    const note = job.note
      ? formatNote({
          title: job.note.title,
          body: job.note.body,
          tags: job.note.tags,
        })
      : '';
    await downloadAssetsAsZip(
      outputs,
      `${job.name || '生成结果'}.zip`,
      note ? { filename: '笔记文案.txt', content: note } : undefined,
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

      <JobErrorView error={job.error} />

      <Row gutter={16}>
        <Col span={14}>
          <Card
            size="small"
            title={`成片（${outputs.length} 张）`}
            extra={
              <Space>
                {job.note && (
                  <Button
                    size="small"
                    icon={<CopyOutlined />}
                    onClick={async () => {
                      const urls = outputs.map((a) => toAbsoluteUrl(a.url)).join('\n');
                      await copyWithToast(urls, '图片链接');
                    }}
                  >
                    复制图片链接
                  </Button>
                )}
                {outputs.length > 0 && (
                  <Button size="small" icon={<DownloadOutlined />} onClick={downloadZip}>
                    下载全部（ZIP）
                  </Button>
                )}
              </Space>
            }
          >
            {outputs.length === 0 ? (
              <Empty description="还没有生成结果" />
            ) : (
              <Image.PreviewGroup>
                <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                  {outputs.map((a) => (
                    <AssetImage key={a.id} asset={a} size={150} />
                  ))}
                </div>
              </Image.PreviewGroup>
            )}
          </Card>

          {products.length > 0 && (
            <Card size="small" title={`本次使用的产品图（${products.length} 张）`} style={{ marginTop: 16 }}>
              <Image.PreviewGroup>
                <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                  {products.map((a) => (
                    <AssetImage key={a.id} asset={a} size={96} />
                  ))}
                </div>
              </Image.PreviewGroup>
              <div className="muted" style={{ marginTop: 8 }}>
                成片里的产品严格取自这些图（先转成白底产品图，再穿到背景图的人物身上）；按上传顺序逐张套用到成片上。
              </div>
            </Card>
          )}

          <Card size="small" title="本次使用的白底产品图" style={{ marginTop: 16 }}>
            {ghosts.length === 0 ? (
              <div className="muted">
                本次没有生成白底产品图（可能转换失败，已回退使用原产品图）。
              </div>
            ) : (
              <>
                <Image.PreviewGroup>
                  <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                    {ghosts.map((a) => (
                      <AssetImage key={a.id} asset={a} size={96} />
                    ))}
                  </div>
                </Image.PreviewGroup>
                <div className="muted" style={{ marginTop: 8 }}>
                  上传的产品图会先转成这种去掉模特和白底的产品图，再穿到模板背景图的人物身上 —— 这样画面里只有一个人，不会出现多余的手。
                </div>
              </>
            )}
          </Card>

          <Card size="small" title="任务信息" style={{ marginTop: 16 }}>
            <Descriptions column={1} size="small">
              <Descriptions.Item label="任务名">{job.name || '未命名生成'}</Descriptions.Item>
              <Descriptions.Item label="状态">
                <Tag color={STATUS_TAG[job.status]?.color}>{STATUS_TAG[job.status]?.text ?? job.status}</Tag>
              </Descriptions.Item>
              <Descriptions.Item label="模板">
                {job.template?.name ?? job.templateName ?? '未使用模板'}
              </Descriptions.Item>
              <Descriptions.Item label="供应商">
                {job.provider?.name ?? '未知'}                {job.provider?.model ? `（${job.provider.model}）` : ''}
              </Descriptions.Item>
              <Descriptions.Item label="姿态">
                {job.poseMode === 'fixed' ? '固定姿态' : '姿势轮换'}
              </Descriptions.Item>
              <Descriptions.Item label="画幅">
                {ASPECT_LABEL[job.aspectRatio ?? '3:4'] ?? job.aspectRatio ?? '3:4'}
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
              {job.imagePrompt && (
                <Descriptions.Item label="送入模型的完整提示词">
                  <pre className="preview-box" style={{ maxHeight: 260 }}>
                    {job.imagePrompt}
                  </pre>
                  <div className="muted" style={{ marginTop: 6 }}>
                    含系统内置的「产品必须来自上传的产品图」硬性约束，以及按实际顺序编号的参考图清单。
                  </div>
                </Descriptions.Item>
              )}
            </Descriptions>
          </Card>
        </Col>

        <Col span={10}>
          {job.note ? (
            <NoteEditor note={job.note} onSaved={() => load()} canRegenerate />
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
