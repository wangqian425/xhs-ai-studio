import { NextResponse } from 'next/server';
import fs from 'node:fs/promises';
import path from 'node:path';

const ROOT = path.resolve(process.cwd(), process.env.LOCAL_STORAGE_DIR ?? '.data/uploads');

export async function GET(_req: Request, ctx: { params: Promise<{ key: string[] }> }) {
  const { key } = await ctx.params;
  const rel = key.join('/');
  const target = path.resolve(ROOT, rel);
  if (!target.startsWith(ROOT)) return new NextResponse('bad path', { status: 400 });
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
