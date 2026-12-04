'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Button, Card, Input, Select, Space, Tag, Tooltip } from 'antd';
import { CopyOutlined, ReloadOutlined, SaveOutlined } from '@ant-design/icons';
import { apiPatch, apiPost } from '@/lib/client';
import { copyWithToast } from '@/lib/feedback';

export type NoteData = {
  id: string;
  title: string;
  body: string;
  tags: string[];
  status?: string;
};

/** 拼成小红书发布格式：标题 + 空行 + 正文 + 空行 + 标签 */
export function formatNote(note: {
  title: string;
  body: string;
  tags: string[];
}): string {
  const tags = (note.tags ?? []).filter(Boolean).map((t) => `#${t}`).join(' ');
  const parts: string[] = [];
  if (note.title?.trim()) parts.push(note.title.trim());
  if (note.body?.trim()) parts.push(note.body.trim());
  if (tags) parts.push(tags);
  return parts.join('\n\n');
}

type Props = {
  note: NoteData;
  /** 保存后回调，便于父组件同步最新内容 */
  onSaved?: (note: NoteData) => void;
  /** 只读模式（详情页查看）时置 false */
  editable?: boolean;
  compact?: boolean;
  /** 是否显示「换一版文案」按钮（需要能调用后端重新生成） */
  canRegenerate?: boolean;
};

export default function NoteEditor({
  note,
  onSaved,
  editable = true,
  compact = false,
  canRegenerate = false,
}: Props) {
  const [title, setTitle] = useState(note.title ?? '');
  const [body, setBody] = useState(note.body ?? '');
  const [tags, setTags] = useState<string[]>(note.tags ?? []);
  const [saving, setSaving] = useState(false);
  const [regenerating, setRegenerating] = useState(false);

  // 页面会定时轮询刷新父级数据。若直接用 props 覆盖本地输入，
  // 用户刚打的字会被冲掉，所以这里只在「换了另一篇笔记」或「用户没有未保存修改」时同步。
  const dirty = useMemo(
    () =>
      title !== (note.title ?? '') ||
      body !== (note.body ?? '') ||
      tags.join('') !== (note.tags ?? []).join(''),
    [title, body, tags, note.title, note.body, note.tags],
  );
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;

  useEffect(() => {
    // 有未保存修改时不要用服务端数据覆盖用户输入
    if (dirtyRef.current) return;
    setTitle(note.title ?? '');
    setBody(note.body ?? '');
    setTags(note.tags ?? []);
  }, [note.id, note.title, note.body, note.tags]);

  async function save() {
    setSaving(true);
    try {
      const updated = await apiPatch<NoteData>(`/api/notes/${note.id}`, { title, body, tags });
      onSaved?.(updated);
    } catch {
      // 失败提示由 client 层统一弹出，这里只负责收尾
    } finally {
      setSaving(false);
    }
  }

  async function copyAll() {
    await copyWithToast(formatNote({ title, body, tags }), '全文');
  }

  /**
   * 换一版文案：重新随机写作角度重新生成，并写回服务端。
   * 生成结果直接覆盖本地输入框，用户可以再手动微调。
   */
  async function regenerate() {
    setRegenerating(true);
    try {
      const res = await apiPost<{ title: string; body: string; tags: string[] }>(
        `/api/notes/${note.id}/regenerate`,
      );
      setTitle(res.title ?? '');
      setBody(res.body ?? '');
      setTags(res.tags ?? []);
      onSaved?.({
        ...note,
        title: res.title ?? '',
        body: res.body ?? '',
        tags: res.tags ?? [],
      });
    } catch {
      // 失败提示由 client 层统一弹出
    } finally {
      setRegenerating(false);
    }
  }

  async function copyField(kind: 'title' | 'body' | 'tags') {
    const text =
      kind === 'title' ? title : kind === 'body' ? body : tags.map((t) => `#${t}`).join(' ');
    const label = kind === 'title' ? '标题' : kind === 'body' ? '正文' : '标签';
    await copyWithToast(text, label);
  }

  return (
    <Card
      size="small"
      title="笔记文案"
      extra={
        <Space>
          <Tooltip title="复制标题">
            <Button size="small" icon={<CopyOutlined />} onClick={() => copyField('title')}>
              标题
            </Button>
          </Tooltip>
          <Tooltip title="复制正文">
            <Button size="small" icon={<CopyOutlined />} onClick={() => copyField('body')}>
              正文
            </Button>
          </Tooltip>
          <Tooltip title="复制标签">
            <Button size="small" icon={<CopyOutlined />} onClick={() => copyField('tags')}>
              标签
            </Button>
          </Tooltip>
          <Button size="small" type="primary" icon={<CopyOutlined />} onClick={copyAll}>
            一键复制全文
          </Button>
          {canRegenerate && (
            <Tooltip title="重新随机一组角度再写一版">
              <Button
                size="small"
                icon={<ReloadOutlined />}
                loading={regenerating}
                onClick={regenerate}
              >
                换一版
              </Button>
            </Tooltip>
          )}
        </Space>
      }
    >
      <Space direction="vertical" size={10} style={{ width: '100%' }}>
        <div>
          <div className="muted" style={{ marginBottom: 4 }}>
            标题
          </div>
          <Input
            value={title}
            readOnly={!editable}
            maxLength={40}
            placeholder="小红书标题"
            onChange={(e) => setTitle(e.target.value)}
          />
        </div>
        <div>
          <div className="muted" style={{ marginBottom: 4 }}>
            正文
          </div>
          <Input.TextArea
            value={body}
            readOnly={!editable}
            rows={compact ? 6 : 12}
            placeholder="正文内容"
            onChange={(e) => setBody(e.target.value)}
          />
        </div>
        <div>
          <div className="muted" style={{ marginBottom: 4 }}>
            标签
          </div>
          <Select
            mode="tags"
            value={tags}
            disabled={!editable}
            style={{ width: '100%' }}
            placeholder="输入后回车添加标签"
            tokenSeparators={[',', '，', ' ']}
            onChange={(v) => setTags(v)}
            tagRender={({ label, closable, onClose }) => (
              <Tag closable={closable} onClose={onClose}>
                {label}
              </Tag>
            )}
          />
        </div>
        {editable && (
          <Space>
            <Button type="primary" icon={<SaveOutlined />} loading={saving} disabled={!dirty} onClick={save}>
              保存修改
            </Button>
            {dirty && <span className="muted">有未保存的修改</span>}
          </Space>
        )}
      </Space>
    </Card>
  );
}
