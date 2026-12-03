'use client';

import { useEffect, useRef } from 'react';

/**
 * 轮询任务的控制句柄。
 * `active` 为 false 时暂停轮询（页面已无待办任务），为 true 时恢复。
 */
export type PollControl = {
  /** 是否有正在跑的任务；只有 true 时才需要继续轮询 */
  active: boolean;
  /** 轮询间隔（毫秒） */
  intervalMs: number;
};

/**
 * 按需轮询。
 *
 * 相比裸用 `setInterval`，这里解决了三个问题：
 *
 * 1. **无任务时自动停。** `control.active` 为 false 时不再发请求，
 *    避免用户什么都没干时接口还在不停跑（工作台 / 生成记录页原先都是无条件 4~5 秒一次）。
 * 2. **页面切走就停。** 标签页不可见（`document.hidden`）时暂停计时器，
 *    回到前台再恢复，不浪费服务器资源。
 * 3. **请求不重叠。** 上一次请求没回来时不会发起下一次，
 *    避免慢接口下请求堆积。
 *
 * @param task  实际执行拉取的函数
 * @param control 轮询开关与间隔
 */
export function usePolling(task: () => void | Promise<void>, control: PollControl): void {
  const { active, intervalMs } = control;

  // 用 ref 持有最新回调，避免调用方每次渲染都重建定时器
  const taskRef = useRef(task);
  taskRef.current = task;

  const activeRef = useRef(active);
  activeRef.current = active;

  const runningRef = useRef(false);

  useEffect(() => {
    if (!active) return;

    let timer: ReturnType<typeof setTimeout> | null = null;
    let disposed = false;

    const tick = async () => {
      // 上一次还在跑就跳过这一轮，避免请求堆积
      if (runningRef.current || disposed) return;
      runningRef.current = true;
      try {
        await taskRef.current();
      } catch {
        // 失败提示由各页面的 client 层统一处理
      } finally {
        runningRef.current = false;
      }
      if (disposed) return;
      timer = setTimeout(tick, intervalMs);
    };

    const start = () => {
      if (timer || disposed) return;
      timer = setTimeout(tick, intervalMs);
    };

    const stop = () => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
    };

    // 页面在后台时不轮询
    const onVisibility = () => {
      if (document.hidden) {
        stop();
      } else {
        start();
      }
    };

    document.addEventListener('visibilitychange', onVisibility);
    if (!document.hidden) start();

    return () => {
      disposed = true;
      stop();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [active, intervalMs]);
}

/**
 * 判断一批任务里是否还有「生成中」的。
 * 用于决定要不要继续轮询。
 */
export function hasRunningJob(jobs: { status?: string }[] | null | undefined): boolean {
  if (!jobs?.length) return false;
  return jobs.some((j) => j.status === 'running');
}
