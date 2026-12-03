'use client';

import { useRef, useState } from 'react';
import { Button, Upload } from 'antd';
import { UploadOutlined } from '@ant-design/icons';
import { uploadFiles } from '@/lib/client';
import { toastSuccess, toastWarning } from '@/lib/feedback';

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
  label?: string;
  hint?: string;
  max?: number;
};

export default function ImageUploader({
  value,
  onChange,
  role,
  templateId,
  label,
  hint,
  max = 12,
}: Props) {
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<any>(null);

  async function handleFiles(files: File[]) {
    const room = max - value.length;
    if (room <= 0) {
      toastWarning(`最多上传 ${max} 张`);
      return;
    }
    const picked = files.slice(0, room);
    setBusy(true);
    try {
      const res = await uploadFiles(
        '/api/uploads',
        picked,
        templateId ? { role, templateId } : { role },
      );
      const assets = (res.assets ?? []) as UploadedAsset[];
      onChange([...value, ...assets]);
      toastSuccess(`已上传 ${assets.length} 张`);
    } catch {
      // 失败提示由 client 层统一弹出
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  }

  return (
    <div>
      {label && <div style={{ marginBottom: 8 }}>{label}</div>}
      <Upload
        ref={fileRef}
        multiple
        accept="image/png,image/jpeg,image/webp"
        beforeUpload={(file) => {
          handleFiles([file]);
          return false;
        }}
        showUploadList={false}
      >
        <Button icon={<UploadOutlined />} loading={busy}>
          上传图片
        </Button>
      </Upload>
      {hint && (
        <div className="muted" style={{ marginTop: 6 }}>
          {hint}
        </div>
      )}
      {value.length > 0 && (
        <div style={{ marginTop: 10, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {value.map((a) => (
            <span key={a.id} style={{ position: 'relative' }}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={a.thumbUrl || a.url}
                alt={a.sourceName}
                style={{ width: 72, height: 72, objectFit: 'cover', borderRadius: 6 }}
              />
              <span
                onClick={() => onChange(value.filter((x) => x.id !== a.id))}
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
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
