'use client';

import { useEffect, useRef, useState } from 'react';
import { Image } from 'antd';
import { InboxOutlined } from '@ant-design/icons';
import { uploadFiles } from '@/lib/client';
import { toastSuccess, toastWarning } from '@/lib/feedback';
import AssetImage from '@/components/AssetImage';

export type UploadedAsset = {
  id: string;
  url: string;
  thumbUrl: string;
  width: number;
  height: number;
  role: string;
  sourceName: string;
};

type Props = {
  /** 上传后的资产列表（受控） */
  value: UploadedAsset[];
  onChange: (assets: UploadedAsset[]) => void;
  /** ref = 模板参考图；product = 生成用的产品图 */
  role: 'ref' | 'product';
  /** 绑定到某个模板（仅 role=ref 有效） */
  templateId?: string;
  /**
   * 额外的上传表单字段。
   * 模板页用它传 refRole（bg = 背景图，pose = 姿势参考图），
   * 让服务端把参考图按职责分类。
   */
  fields?: Record<string, string>;
  label?: string;
  hint?: string;
  max?: number;
  /**
   * 替换模式：上传的新图会顶掉已有的图，而不是追加。
   *
   * 背景图只有 1 个位置，如果用 max={1} 限制，用户必须先点 × 删掉旧的
   * 才能换图；replace 让「上传即替换」，少一步操作。
   */
  replace?: boolean;
  /**
   * 点「×」移除时的额外清理回调。
   * 工作台传它：移除的同时把服务端那条暂存素材记录删掉，
   * 免得磁盘上堆积没人引用的图。模板编辑器不传，维持「保存时解绑」的行为。
   */
  onRemove?: (asset: UploadedAsset) => void | Promise<void>;
};

/** 与服务端 src/app/api/uploads/route.ts 保持一致 */
const ACCEPT = 'image/png,image/jpeg,image/webp';
const MAX_BYTES = 20 * 1024 * 1024;

export default function ImageUploader({
  value,
  onChange,
  role,
  templateId,
  fields,
  label,
  hint,
  max = 12,
  replace = false,
  onRemove,
}: Props) {
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  // 拖拽过程中会连续触发 dragleave，用计数判断是否真的离开了区域
  const dragDepth = useRef(0);

  /** 客户端校验：类型、大小、数量 */
  function validate(files: File[]): File[] {
    // 替换模式：只保留最后一张，整个替换掉旧的
    const room = replace ? 1 : max - value.length;
    if (room <= 0) {
      toastWarning(`最多上传 ${max} 张，已达到上限`);
      return [];
    }
    const badType = files.find((f) => !['image/png', 'image/jpeg', 'image/webp'].includes(f.type));
    if (badType) {
      toastWarning(`「${badType.name}」不是 PNG/JPG/WebP 格式，已跳过`);
    }
    const badSize = files.find((f) => f.size > MAX_BYTES);
    if (badSize) {
      toastWarning(`「${badSize.name}」超过 20MB，已跳过`);
    }
    const ok = files.filter(
      (f) =>
        ['image/png', 'image/jpeg', 'image/webp'].includes(f.type) &&
        f.size <= MAX_BYTES,
    );
    if (ok.length > room) {
      toastWarning(`本次最多还能上传 ${room} 张，多余的已忽略`);
      return ok.slice(0, room);
    }
    return ok;
  }

  async function handleFiles(files: File[]) {
    if (!files.length) return;
    const picked = validate(files);
    if (!picked.length) return;

    setBusy(true);
    try {
      const res = await uploadFiles(
        '/api/uploads',
        picked,
        {
          ...(templateId ? { role, templateId } : { role }),
          ...(fields ?? {}),
        },
      );
      const assets = (res.assets ?? []) as UploadedAsset[];
      // 替换模式：顶掉原来的图（旧的会随模板保存时被解绑）
      onChange(replace ? assets : [...value, ...assets]);
      toastSuccess(`已上传 ${assets.length} 张图片`);
    } catch {
      // 失败提示由 client 层统一弹出
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  }

  function onDrop(e: React.DragEvent) {
    e.preventDefault();
    dragDepth.current = 0;
    setDragging(false);
    const files = Array.from(e.dataTransfer.files ?? []);
    void handleFiles(files);
  }

  // 支持直接粘贴剪贴板里的图片。
  // 监听在 document 上，这样不用先点一下上传区；
  // 但焦点在输入框里时不拦截，避免影响正常的文本粘贴。
  useEffect(() => {
    function onDocPaste(e: ClipboardEvent) {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      ) {
        return;
      }
      const files = Array.from(e.clipboardData?.files ?? []);
      if (!files.length) return;
      e.preventDefault();
      void handleFiles(files);
    }
    document.addEventListener('paste', onDocPaste);
    return () => document.removeEventListener('paste', onDocPaste);
    // handleFiles 依赖最新的 value，这里用 ref 读取，避免每次渲染重新绑定
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [max, value.length, role, templateId]);

  const remaining = max - value.length;

  return (
    <div>
      {label && <div style={{ marginBottom: 8 }}>{label}</div>}

      <div
        className={`upload-dropzone${dragging ? ' dragging' : ''}`}
        onClick={() => fileRef.current?.click()}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') fileRef.current?.click();
        }}
        onDragEnter={(e) => {
          e.preventDefault();
          dragDepth.current += 1;
          setDragging(true);
        }}
        onDragOver={(e) => {
          e.preventDefault();
          e.dataTransfer.dropEffect = 'copy';
        }}
        onDragLeave={(e) => {
          e.preventDefault();
          dragDepth.current -= 1;
          if (dragDepth.current <= 0) {
            dragDepth.current = 0;
            setDragging(false);
          }
        }}
        onDrop={onDrop}
        role="button"
        tabIndex={0}
        aria-label="点击选择图片，或把图片拖到这里上传"
      >
        <InboxOutlined className="upload-dropzone-icon" />
        <div className="upload-dropzone-title">
          {dragging ? '松开鼠标即可上传' : '点击选择图片，或把图片拖到这里'}
        </div>
        <div className="upload-dropzone-hint">
          也可以直接粘贴剪贴板里的图片 · 支持 PNG / JPG / WebP，单张 20MB 以内
          {remaining > 0 ? ` · 还能上传 ${remaining} 张` : ' · 已达数量上限'}
        </div>
        <input
          ref={fileRef}
          type="file"
          accept={ACCEPT}
          multiple
          hidden
          onChange={(e) => {
            const files = Array.from(e.target.files ?? []);
            void handleFiles(files);
          }}
        />
        {busy && <div className="upload-dropzone-busy">正在上传…</div>}
      </div>

      {hint && (
        <div className="muted" style={{ marginTop: 6 }}>
          {hint}
        </div>
      )}

      {value.length > 0 && (
        <Image.PreviewGroup>
          <div style={{ marginTop: 10, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {value.map((a) => (
              <div key={a.id} style={{ position: 'relative' }}>
                <AssetImage asset={a} size={72} />
                <span
                  onClick={() => {
                    onChange(value.filter((x) => x.id !== a.id));
                    void onRemove?.(a);
                  }}
                  title="移除"
                  style={{
                    position: 'absolute',
                    top: -6,
                    right: -6,
                    cursor: 'pointer',
                    background: '#fff',
                    borderRadius: '50%',
                    padding: '0 5px',
                    boxShadow: '0 0 4px rgba(0,0,0,.2)',
                    lineHeight: 1.2,
                  }}
                >
                  ×
                </span>
              </div>
            ))}
          </div>
        </Image.PreviewGroup>
      )}
    </div>
  );
}
