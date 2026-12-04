import { NextResponse } from 'next/server';
import fs from 'node:fs/promises';
import path from 'node:path';
import { STORAGE_ROOT } from '@/lib/storageRoot';

export const runtime = 'nodejs';

export async function GET(_req: Request, ctx: { params: Promise<{ key: string[] }> }) {
  const { key } = await ctx.params;
  const rel = key.join('/');
  const target = path.resolve(STORAGE_ROOT, rel);
  // 防止 key 越界访问到存储根目录之外
  const relative = path.relative(STORAGE_ROOT, target);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
    return new NextResponse('bad path', { status: 400 });
  }
  try {
    const buf = await fs.readFile(target);
    const ext = path.extname(target).toLowerCase();
    const type = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
    return new NextResponse(new Uint8Array(buf), {
      headers: { 'Content-Type': type, 'Cache-Control': 'public, max-age=31536000, immutable' },
    });
  } catch {
    return new NextResponse('not found', { status: 404 });
  }
}
