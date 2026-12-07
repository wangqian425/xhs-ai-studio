'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  Button,
  Card,
  Form,
  Input,
  Modal,
  Select,
  Space,
  Switch,
  Table,
  Tag,
  Typography,
} from 'antd';
import { DeleteOutlined, KeyOutlined, PlusOutlined, UserOutlined } from '@ant-design/icons';
import { apiDelete, apiGet, apiPatch, apiPost } from '@/lib/client';
import { confirmDanger } from '@/lib/feedback';

export type UserRow = {
  id: string;
  username: string;
  displayName: string;
  role: string;
  enabled: boolean;
  createdAt: string;
};

export default function UsersPage() {
  const [list, setList] = useState<UserRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [resetTarget, setResetTarget] = useState<UserRow | null>(null);
  const [createForm] = Form.useForm();
  const [resetForm] = Form.useForm();

  const load = useCallback(async () => {
    try {
      setList(await apiGet<UserRow[]>('/api/users'));
    } catch {
      // 失败提示由 client 层统一弹出
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function create(values: {
    username: string;
    password: string;
    displayName?: string;
    role?: string;
  }) {
    try {
      await apiPost('/api/users', values);
      setOpen(false);
      createForm.resetFields();
      await load();
    } catch {
      // 失败提示由 client 层统一弹出
    }
  }

  async function resetPassword(values: { password: string }) {
    if (!resetTarget) return;
    try {
      await apiPatch(`/api/users/${resetTarget.id}`, { password: values.password });
      setResetTarget(null);
      resetForm.resetFields();
      await load();
    } catch {
      // 失败提示由 client 层统一弹出
    }
  }

  async function toggleRole(row: UserRow) {
    const next = row.role === 'admin' ? 'user' : 'admin';
    setBusyId(row.id);
    try {
      await apiPatch(`/api/users/${row.id}`, { role: next });
      await load();
    } catch {
      // 失败提示由 client 层统一弹出
    } finally {
      setBusyId(null);
    }
  }

  async function toggleEnabled(row: UserRow) {
    setBusyId(row.id);
    try {
      await apiPatch(`/api/users/${row.id}`, { enabled: !row.enabled });
      await load();
    } catch {
      // 失败提示由 client 层统一弹出
    } finally {
      setBusyId(null);
    }
  }

  async function remove(row: UserRow) {
    const confirmed = await confirmDanger({
      title: `删除账号「${row.username}」？`,
      content: (
        <div>
          <p style={{ marginBottom: 6 }}>该账号会立即失效，已登录的会话也会作废。</p>
          <p style={{ marginBottom: 0 }}>此操作不可撤销。</p>
        </div>
      ),
    });
    if (!confirmed) return;

    setBusyId(row.id);
    try {
      await apiDelete(`/api/users/${row.id}`);
      await load();
    } catch {
      // 失败提示由 client 层统一弹出
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="page">
      <Card
        title={
          <Space>
            <UserOutlined />
            用户管理
          </Space>
        }
        extra={
          <Button
            type="primary"
            icon={<PlusOutlined />}
            onClick={() => {
              createForm.resetFields();
              setOpen(true);
            }}
          >
            新建账号
          </Button>
        }
        size="small"
      >
        <div className="muted" style={{ marginBottom: 12 }}>
          管理员可以管理全部账号与密码；普通账号只能使用工作台、模板与生成记录，看不到生图供应商与用户管理。
        </div>

        <Table
          rowKey="id"
          loading={loading}
          dataSource={list}
          pagination={false}
          columns={[
            {
              title: '用户名',
              dataIndex: 'username',
              render: (v: string) => <strong>{v}</strong>,
            },
            {
              title: '昵称',
              dataIndex: 'displayName',
              render: (v: string) => v || <span className="muted">—</span>,
            },
            {
              title: '角色',
              dataIndex: 'role',
              render: (v: string) =>
                v === 'admin' ? <Tag color="gold">管理员</Tag> : <Tag>普通账号</Tag>,
            },
            {
              title: '状态',
              dataIndex: 'enabled',
              render: (v: boolean) =>
                v ? <Tag color="green">已启用</Tag> : <Tag color="red">已停用</Tag>,
            },
            {
              title: '创建时间',
              dataIndex: 'createdAt',
              render: (v: string) => new Date(v).toLocaleString('zh-CN'),
            },
            {
              title: '操作',
              key: 'op',
              render: (_: unknown, row: UserRow) => (
                <Space wrap>
                  <Button
                    size="small"
                    icon={<KeyOutlined />}
                    onClick={() => {
                      resetForm.resetFields();
                      setResetTarget(row);
                    }}
                  >
                    重置密码
                  </Button>
                  <Button size="small" loading={busyId === row.id} onClick={() => toggleRole(row)}>
                    {row.role === 'admin' ? '降为普通账号' : '设为管理员'}
                  </Button>
                  <Space size={4}>
                    <span className="muted">{row.enabled ? '已启用' : '已停用'}</span>
                    <Switch
                      size="small"
                      checked={row.enabled}
                      disabled={busyId === row.id}
                      onChange={() => toggleEnabled(row)}
                    />
                  </Space>
                  <Button
                    size="small"
                    danger
                    icon={<DeleteOutlined />}
                    loading={busyId === row.id}
                    onClick={() => remove(row)}
                  >
                    删除
                  </Button>
                </Space>
              ),
            },
          ]}
        />
      </Card>

      <Modal
        title="新建账号"
        open={open}
        onCancel={() => setOpen(false)}
        onOk={() => createForm.submit()}
        okText="创建"
        cancelText="取消"
        destroyOnHidden
      >
        <Form form={createForm} layout="vertical" onFinish={create}>
          <Form.Item
            name="username"
            label="用户名"
            extra="3-32 位，字母 / 数字 / 下划线 / 点 / 短横线"
            rules={[{ required: true, message: '请填写用户名' }]}
          >
            <Input placeholder="例如：zhangsan" />
          </Form.Item>
          <Form.Item
            name="password"
            label="初始密码"
            extra="至少 8 位，且同时包含字母和数字"
            rules={[{ required: true, message: '请填写初始密码' }]}
          >
            <Input.Password placeholder="请输入初始密码" />
          </Form.Item>
          <Form.Item name="displayName" label="昵称">
            <Input placeholder="选填，只用于展示" />
          </Form.Item>
          <Form.Item name="role" label="角色" initialValue="user">
            <Select
              options={[
                { value: 'user', label: '普通账号' },
                { value: 'admin', label: '管理员' },
              ]}
            />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        title={`重置密码${resetTarget ? ` · ${resetTarget.username}` : ''}`}
        open={Boolean(resetTarget)}
        onCancel={() => setResetTarget(null)}
        onOk={() => resetForm.submit()}
        okText="重置"
        cancelText="取消"
        destroyOnHidden
      >
        <Form form={resetForm} layout="vertical" onFinish={resetPassword}>
          <Form.Item
            name="password"
            label="新密码"
            extra="至少 8 位，且同时包含字母和数字"
            rules={[{ required: true, message: '请填写新密码' }]}
          >
            <Input.Password placeholder="请输入新密码" />
          </Form.Item>
        </Form>
      </Modal>

      <Typography.Paragraph className="muted" style={{ marginTop: 12 }}>
        提示：普通账号不能进入「生图供应商」与「用户管理」；删号或停用后，该账号的登录状态会立刻失效。
      </Typography.Paragraph>
    </div>
  );
}
