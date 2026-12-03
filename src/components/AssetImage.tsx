'use client';

import { Button, Image, Tooltip } from 'antd';
import { CopyOutlined, DownloadOutlined, LinkOutlined } from '@ant-design/icons';
import { copyWithToast } from '@/lib/feedback';
import { copyImageToClipboard, downloadImage, toAbsoluteUrl } from '@/lib/imageActions';

export type AssetLike = {
  id: string;
  url: string;
  thumbUrl?: string | null;
  sourceName?: string | null;
};

type Props = {
  asset: AssetLike;
  /** 缩略图边长（px），默认 96 */
  size?: number;
  /** 是否显示悬浮操作条（复制图片 / 下载图片 / 复制链接） */
  showActions?: boolean;
  alt?: string;
  style?: React.CSSProperties;
};

/**
 * 统一的图片缩略图。
 *
 * - 点击进入 antd 预览弹层（可缩放、左右切换），不再直接打开图片链接
 * - 悬浮操作条：复制图片到剪贴板 / 下载图片 / 复制图片链接
 *
 * 外层若包了 antd 的 `Image.PreviewGroup`，这里的图片会自动加入该组，
 * 预览时可以左右切换查看整批图片（预览用的是原图 url）。
 */
export default function AssetImage({
  asset,
  size = 96,
  showActions = true,
  alt,
  style,
}: Props) {
  const thumb = asset.thumbUrl || asset.url;

  return (
    <div className="asset-thumb" style={{ width: size, height: size, ...style }}>
      <Image
        src={thumb}
        alt={alt ?? asset.sourceName ?? '图片'}
        width={size}
        height={size}
        preview={{ src: asset.url, mask: '查看大图' }}
        style={{ objectFit: 'cover', borderRadius: 6 }}
      />
      {showActions && (
        <div className="asset-thumb-actions">
          <Tooltip title="复制图片到剪贴板">
            <Button
              size="small"
              type="text"
              icon={<CopyOutlined />}
              onClick={(e) => {
                e.stopPropagation();
                copyImageToClipboard(asset.url);
              }}
            />
          </Tooltip>
          <Tooltip title="下载图片">
            <Button
              size="small"
              type="text"
              icon={<DownloadOutlined />}
              onClick={(e) => {
                e.stopPropagation();
                downloadImage(asset.url, asset.sourceName ?? undefined);
              }}
            />
          </Tooltip>
          <Tooltip title="复制图片链接">
            <Button
              size="small"
              type="text"
              icon={<LinkOutlined />}
              onClick={(e) => {
                e.stopPropagation();
                copyWithToast(toAbsoluteUrl(asset.url), '图片链接');
              }}
            />
          </Tooltip>
        </div>
      )}
    </div>
  );
}
