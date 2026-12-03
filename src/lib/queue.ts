import IORedis from 'ioredis';
import { Queue } from 'bullmq';

export const redisConnection = new IORedis(process.env.REDIS_URL ?? 'redis://localhost:6380', {
  maxRetriesPerRequest: null,
  enableReadyCheck: false,
});

export const jobQueue = new Queue('xhs-jobs', { connection: redisConnection });

export async function enqueueJob(jobId: string) {
  await jobQueue.add(
    'generate',
    { jobId },
    { jobId: `job-${jobId}`, attempts: 1, removeOnComplete: 200, removeOnFail: 200 },
  );
}
