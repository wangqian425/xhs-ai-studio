/**
 * 姿势池（pose pool）。
 *
 * 背景：
 *   换装流程里，背景图是**唯一的人物锚点**（排参考图第 1 位），
 *   人物的身份、姿态、场景、光线都从它来。历史实现里提示词明确写着
 *   「保留姿态、动作、取景视角……其余一切不变」，所以同一批成片的姿势
 *   必然完全一样 —— 不是模型做不到，是我们自己锁死的。
 *
 *   这套姿势池的作用就是**在保持身份锚点不变的前提下放开姿态**。
 *
 * 档位按「服装正面还看不看得见」分级，而不是按动作幅度分级 ——
 * 小红书种草图的核心信息是衣服正面，转到 90° 之后正面就没了，
 * 那样的成片再好看也没有使用价值，所以最高只开放到 45°。
 *
 * 三条必须同时成立的约束：
 *   1. 身份锁死：脸、五官、发型、肤色、体型与背景参考图完全一致。
 *      放开的是姿态，不是人 —— 换脸等于整组图废了。
 *   2. 动作语义继承：背景图里在做什么（对镜自拍 / 举着手机）必须保留，
 *      姿态可以变，行为不能变，否则画面逻辑会崩。
 *   3. 保真补偿：转身后服装正面信息会损失，需要额外约束补一句，
 *      否则模型会自己「补」出参考图里没有的细节。
 */

/** 一个姿势档位 */
export type PoseVariant = {
  /** 唯一标识，落库用 */
  key: string;
  /** 界面显示名 */
  label: string;
  /** 姿势指令：只描述身体，不涉及服装 / 场景 / 光线 */
  instruction: string;
  /** 该档位需要补的保真补偿约束（空 = 不需要） */
  fidelityNote: string;
  /** 服装正面可见度（百分比），用于界面提示用户预期 */
  visibility: number;
};

/**
 * 全部姿势档位。
 *
 * `same` 是「与参考图相同」，即放开前的基线 —— 它只在固定姿态模式下使用，
 * 不参与轮换（轮换池见 POSE_ROTATION_POOL），否则一批图里会混入重复姿势。
 */
export const POSE_VARIANTS: PoseVariant[] = [
  {
    key: 'same',
    label: '与参考图相同',
    instruction: '身体姿态与参考图完全一致',
    fidelityNote: '',
    visibility: 100,
  },
  {
    key: 'lean',
    label: '重心偏移（正面）',
    instruction:
      '身体仍正面朝向镜头，重心移到一条腿上，肩线略微倾斜，' +
      '头部保持与参考图相近的朝向与表情。',
    fidelityNote: '',
    visibility: 100,
  },
  {
    key: 'quarter',
    label: '微侧 25°',
    instruction:
      '身体相对镜头转开约 25 度，头部转回看向镜头，' +
      '面部与参考图保持一致。',
    fidelityNote:
      '服装正面必须仍然完整可见，门襟、口袋、Logo 与正面图案不得因转身被遮挡或移出视野。',
    visibility: 85,
  },
  {
    key: 'side',
    label: '侧身 45°',
    instruction:
      '身体相对镜头转开约 45 度，头部转回看向镜头，' +
      '面部与参考图保持一致，手臂自然垂放。',
    fidelityNote:
      '服装正面必须仍然可见，门襟、口袋、Logo 与正面图案不得因转身被遮挡或移出视野，' +
      '侧面不得露出参考图中不存在的款式细节。',
    visibility: 70,
  },
];

/**
 * 参与轮换的姿势池。
 *
 * 不含 `same`：既然用户选了「姿势池轮换」，就是要每张都不一样，
 * 混进一张与参考图同姿势的等于浪费一个名额。
 */
export const POSE_ROTATION_POOL: string[] = ['lean', 'quarter', 'side'];

/** 按 key 取档位；取不到就回退到第一档 */
export function poseByKey(key: string): PoseVariant {
  return POSE_VARIANTS.find((p) => p.key === key) ?? POSE_VARIANTS[0];
}

/** 姿势池里的合法 key 列表（供 API 校验） */
export const POSE_KEYS: string[] = POSE_VARIANTS.map((p) => p.key);

/**
 * 按张数分配姿势。
 *
 * 用「洗牌后取前 N」而不是纯随机：
 *   池子 3 档、生成 5 张时，纯随机可能连续撞车；
 *   洗牌后顺序取、再循环，能保证前 N 张互不重复。
 *
 * 洗牌用固定种子的伪随机 —— 同一批任务重试时分配结果不变，
 * 否则「重试」会得到完全不同的姿势配对，没法复现问题。
 */
export function pickPoses(opts: {
  /** 成片张数 */
  total: number;
  /** 随机种子基数 */
  seed: number;
  /** 用户指定的档位；为空则用全部轮换档位 */
  keys?: string[];
}): PoseVariant[] {
  const requested = (opts.keys ?? []).filter((k) =>
    POSE_ROTATION_POOL.includes(k),
  );
  const pool = requested.length ? requested : POSE_ROTATION_POOL;
  const total = Math.max(1, opts.total);

  const shuffled = shuffle(pool, opts.seed);
  const out: PoseVariant[] = [];
  for (let i = 0; i < total; i++) {
    out.push(poseByKey(shuffled[i % shuffled.length]));
  }
  return out;
}

/**
 * 固定种子洗牌（Fisher–Yates + mulberry32）。
 *
 * 刻意不用 Math.random —— 那会让每次生成的分张都不一样，
 * 重试时无法复现，也没法在回归脚本里断言。
 */
function shuffle<T>(items: T[], seed: number): T[] {
  const rand = mulberry32(seed);
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/** mulberry32：小而快的确定性伪随机数发生器 */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
