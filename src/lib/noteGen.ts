import type { NoteOutput } from '@/lib/text';
import { generateNote, fallbackNote } from '@/lib/text';
import { buildNoteContext } from '@/lib/noteContext';
import { describeImages } from '@/lib/vision';

/**
 * 「给某个任务生成文案」的统一入口。
 *
 * worker 首次生成、详情页「换一版」都走这里，
 * 保证两条路径的随机角度、视觉描述、兜底文案逻辑完全一致。
 */

export type NoteJobInfo = {
  id: string;
  prompt: string;
  negative?: string;
  extraPrompt?: string;
  templateName?: string;
  templateId?: string | null;
};

export type NoteSource = {
  /** 产品图文件名（通常是款号） */
  productNames: string[];
  /** 成片地址，用于视觉模型看图 */
  outputUrls: string[];
};

export async function composeNote(
  job: NoteJobInfo,
  source: NoteSource,
  opts: { avoidTitles?: string[] } = {},
): Promise<NoteOutput> {
  const ctx = await buildNoteContext(job.templateId, source.productNames);
  const avoidTitles = [...(opts.avoidTitles ?? []), ...ctx.avoidTitles];

  // 有视觉模型时，先让模型看一遍成片，再据图写文案
  const imageDescriptions = await describeImages(source.outputUrls);

  try {
    return await generateNote({
      prompt: job.prompt,
      templateName: job.templateName || undefined,
      extraPrompt: job.extraPrompt || undefined,
      imageCount: source.outputUrls.length,
      imageDescriptions,
      angles: ctx.angles,
      opening: ctx.opening,
      seed: ctx.seed,
      avoidTitles,
      productNames: ctx.productNames,
    });
  } catch {
    // 没配文案模型 / 调用失败时的兜底初稿（同样每次都不一样）
    return fallbackNote(job.prompt, {
      angles: ctx.angles,
      seed: ctx.seed,
      productNames: ctx.productNames,
    });
  }
}
