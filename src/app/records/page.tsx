'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Button, Card, Empty, Input, Select, Space, Spin, Table, Tag } from 'antd';
import { apiGet, apiPost } from '@/lib/client';

type Asset = {
  id: string;
  url: string;
  thumbUrl: string;
  role: string;
  sourceName: string;
};

type Note = {
  id: string;
  title: string;
  body: string;
  tags: string[];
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
  note: Note | null;
};

const STATUS_TAG: Record<string, { color: string; text: string }> = {
  running: { color: 'processing', text: '生成中' },
  succeeded: { color: 'success', text: '已完成' },
  failed: { color: 'error', text: '失败' },
};

export default function RecordsPage() {
  const [jobs, setJobs] = useState<Job[]>([]);
  const [loading, setLoading] = useState(true);
  const [keyword, setKeyword] = useState('');
  const [status, setStatus] = useState<string | undefined>();

  const load = useCallback(async () => {
    try {
      const data = await apiGet<Job[]>('/api/jobs');
      setJobs(data);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    const timer = setInterval(load, 5000);
    return () => clearInterval(timer);
  }, [load]);

  async function retry(id: string) {
    await apiPost(`/api/jobs/${id}/retry`);
    load();
  }

  const filtered = jobs.filter((j) => {
    if (status && j.status !== status) return false;
    if (!keyword.trim()) return true;
    const kw = keyword.trim().toLowerCase();
    return (
      (j.name ?? '').toLowerCase().includes(kw) ||
      (j.note?.title ?? '').toLowerCase().includes(kw) ||
      (j.template?.name ?? '').toLowerCase().includes(kw) ||
      (j.provider?.name ?? '').toLowerCase().includes(kw)
    );
  });

  return (
    <div className="page">
      <Card
        title="生成记录"
        extra={
          <Space>
            <Input
              placeholder="搜索任务名 / 笔记标题 / 模板"
              allowClear
              style={{ width: 240 }}
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
            />
            <Select
              allowClear
              placeholder="全部状态"
              style={{ width: 130 }}
              value={status}
              onChange={setStatus}
              options={[
                { value: 'succeeded', label: '已完成' },
                { value: 'running', label: '生成中' },
                { value: 'failed', label: '失败' },
              ]}
            />
            <Button onClick={load}>刷新</Button>
          </Space>
        }
      >
        {loading ? (
          <div style={{ textAlign: 'center', padding: 40 }}>
            <Spin />
          </div>
        ) : filtered.length === 0 ? (
          <Empty description="没有符合条件的记录" />
        ) : (
          <Table
            rowKey="id"
            size="small"
            dataSource={filtered}
            pagination={{ pageSize: 12 }}
            columns={[
              {
                title: '任务',
                dataIndex: 'name',
                render: (v: string, row: Job) => (
                  <div>
                    <Link href={`/records/${row.id}`}>
                      <strong>{v || '未命名生成'}</strong>
                    </Link>
                    <div className="muted" style={{ fontSize: 12 }}>
                      {row.template?.name ?? row.templateName ?? '未用模板'} ·{' '}
                      {row.provider?.name ?? '未知供应商'} · {row.count} 张 ·{' '}
                      {new Date(row.createdAt).toLocaleString('zh-CN')}
                    </div>
                  </div>
                ),
              },
              {
                title: '状态',
                dataIndex: 'status',
                render: (v: string, row: Job) => (
                  <Space direction="vertical" size={2}>
                    <Tag color={STATUS_TAG[v]?.color}>{STATUS_TAG[v]?.text ?? v}</Tag>
                    {row.error?.message && (
                      <span style={{ fontSize: 12, color: '#cf1322' }}>{row.error.message}</span>
                    )}
                  </Space>
                ),
              },
              {
                title: '成片',
                dataIndex: 'assets',
                render: (assets: Asset[], row: Job) => (
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    {assets
                      .filter((a) => a.role === 'output')
                      .slice(0, 4)
                      .map((a) => (
                        <Link key={a.id} href={`/records/${row.id}`}>
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={a.thumbUrl || a.url}
                            alt={a.sourceName}
                            style={{ width: 44, height: 44, objectFit: 'cover', borderRadius: 4 }}
                          />
                        </Link>
                      ))}
                  </div>
                ),
              },
              {
                title: '笔记标题',
                dataIndex: 'note',
                render: (note: Note | null) =>
                  note ? note.title || <span className="muted">（无标题）</span> : <span className="muted">—</span>,
              },
              {
                title: '操作',
                key: 'op',
                render: (_: unknown, row: Job) => (
                  <Space>
                    <Link href={`/records/${row.id}`}>
                      <Button size="small" type="primary">
                        详情
                      </Button>
                    </Link>
                    <Button size="small" onClick={() => retry(row.id)}>
                      重新生成
                    </Button>
                  </Space>
                ),
              },
            ]}
          />
        )}
      </Card>
    </div>
  );
}
