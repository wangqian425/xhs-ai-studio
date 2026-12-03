'use client';

import Link from 'next/link';
import { Table, Tag } from 'antd';

export type ProjectRow = {
  id: string;
  name: string;
  status: string;
  createdAt: string;
  taskCount: number;
  noteCount: number;
};

const STATUS_LABEL: Record<string, { text: string; color: string }> = {
  draft: { text: '草稿', color: 'default' },
  background: { text: '阶段一 背景', color: 'blue' },
  model: { text: '阶段二 模特', color: 'purple' },
  copy: { text: '阶段三 文案', color: 'green' },
  done: { text: '已完成', color: 'green' },
  failed: { text: '失败', color: 'red' },
};

export default function ProjectTable({ projects }: { projects: ProjectRow[] }) {
  return (
    <Table
      rowKey="id"
      dataSource={projects}
      pagination={false}
      locale={{ emptyText: '还没有项目，先新建一个' }}
      columns={[
        {
          title: '项目',
          dataIndex: 'name',
          render: (v: string, row) => (
            <Link href={`/projects/${row.id}`}>
              <strong>{v}</strong>
            </Link>
          ),
        },
        {
          title: '状态',
          dataIndex: 'status',
          render: (v: string) => <Tag color={STATUS_LABEL[v]?.color}>{STATUS_LABEL[v]?.text ?? v}</Tag>,
        },
        { title: '任务数', dataIndex: 'taskCount' },
        { title: '笔记数', dataIndex: 'noteCount' },
        {
          title: '创建时间',
          dataIndex: 'createdAt',
          render: (v: string) => new Date(v).toLocaleString('zh-CN'),
        },
      ]}
    />
  );
}
