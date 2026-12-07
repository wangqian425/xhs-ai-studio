/**
 * 回归断言：固定姿态模式的提示词必须与改造前完全一致。
 *
 * 这条断言是整套改造的安全底线 —— 用户现在最满意的效果
 * （产品保真度）正是靠「姿态锁死」换来的，一字都不能动。
 */
import { buildImagePrompt, buildVariantNote } from '../src/lib/imagePrompt.ts';
import { pickPoses, POSE_VARIANTS } from '../src/lib/posePool.ts';

const refs = [
  { role: 'bg', url: 'https://x/bg.jpg' },
  { role: 'product', url: 'https://x/p.jpg' },
];

const tpl =
  '对镜自拍风格的真实手机照片，竖版 3:4。\n\n' +
  '画面：保留背景参考图中人物的身份、姿态、动作、身体朝向、手持物与取景视角，人物怎么站、脸怎么挡、手机举在哪，都照原样，不要改动；保留原图的场景、光线与色调。';

const cn = (s) => ((s || '').match(/[\u4e00-\u9fa5]/g) || []).length;
const failures = [];
const check = (cond, msg) => {
  if (!cond) failures.push(msg);
  console.log(`${cond ? '  ok' : 'FAIL'}  ${msg}`);
};

console.log('\n[A] 固定姿态模式：提示词与改造前逐字一致');
const fixedNote = buildVariantNote({
  refs,
  productSlot: { sourceName: '1' },
  productTotal: 1,
  index: 0,
  total: 3,
  poseFlexible: false,
});
const fixedPrompt = buildImagePrompt({
  refs,
  templatePrompt: tpl,
  variantNote: fixedNote,
});

// 改造前 baseline：手工按原实现的拼装顺序复原
const dutyBg =
  '画面主体。保留图中人物的身份、姿态、动作、身体朝向、手持物、取景视角，以及场景、光线、色调；只把人物身上的服装替换成第 2 张里的商品，其余一切不变。若图中没有人，就在同一场景中按描述生成一位模特。';
const dutyProd =
  '干净的白底产品图，只需把其中的商品穿到第 1 张的人物身上。商品的款式、颜色、材质、图案、版型、Logo、配件必须与第 2 张完全一致，不得替换、不得重新设计、不得臆造细节、不得改配色、不得增删单品。';
const baseline = [
  `【参考图清单】\n第 1 张：背景参考图 —— ${dutyBg}\n第 2 张：产品参考图 —— ${dutyProd}`,
  '本提示词中的「参考图」「上传的图」默认指产品参考图；人物与场景只来自背景参考图。',
  tpl,
  fixedNote,
  '【重申】人物与场景取自背景参考图。服装必须整体替换为产品参考图里的商品，不得保留原服装。',
].join('\n\n');

check(fixedPrompt === baseline, '固定姿态模式的提示词与改造前完全相同');
check(fixedPrompt.includes('姿态、动作、取景视角'), '固定姿态仍包含「姿态保持不变」');
check(!fixedPrompt.includes('本张姿态'), '固定姿态不含「本张姿态」段');

console.log('\n[B] 姿势池模式：放开姿态但锁死身份');
const poses = pickPoses({ total: 4, seed: 12345 });
const poseNote = buildVariantNote({
  refs,
  productSlot: { sourceName: '1' },
  productTotal: 1,
  index: 0,
  total: 4,
  poseFlexible: true,
});
const posePrompt = buildImagePrompt({
  refs,
  templatePrompt: tpl,
  variantNote: poseNote,
  poseInstruction: poses[0].instruction,
  poseFidelity: poses[0].fidelityNote,
});

check(posePrompt.includes('【本张姿态】'), '姿势池模式包含「本张姿态」段');
check(
  posePrompt.includes('身体姿态按「本张姿态」执行'),
  '背景图职责里姿态改为「按本张姿态执行」',
);
check(
  !posePrompt.includes('姿态、动作、身体朝向、手持物、取景视角，以及场景'),
  '背景图职责里不再锁姿态 / 动作 / 取景视角',
);
check(
  posePrompt.includes('脸、五官、发型、肤色、体型'),
  '身份被明确锁死',
);
check(
  posePrompt.includes('身份与行为方式（脸怎么挡、手机举在哪、在做什么）照原样'),
  '显式划清了「照原样」的边界，化解与模板文案的冲突',
);
check(
  posePrompt.includes('人物身份与场景取自背景参考图'),
  '末尾重申改成「人物身份与场景」',
);
check(!poseNote.includes('姿态、动作、取景视角、场景与光线保持不变'), '变体说明不再重复姿态职责');

console.log('\n[C] 姿势分配');
check(poses.length === 4, `分配了 ${poses.length} 个姿势（期望 4）`);
const keys = poses.map((p) => p.key);
// 池子只有 3 档、生成 4 张时，第 4 张必然回绕 ——
// 正确的断言是「前 min(池子, 张数) 张互不重复」。
const uniqueCount = Math.min(3, 4);
check(
  new Set(keys.slice(0, uniqueCount)).size === uniqueCount,
  `前 ${uniqueCount} 张姿势互不重复（池子 3 档，第 4 张回绕）`,
);
check(
  keys.every((k) => k !== 'same'),
  '轮换池里不含「与参考图相同」',
);
const again = pickPoses({ total: 4, seed: 12345 });
check(
  JSON.stringify(again.map((p) => p.key)) === JSON.stringify(keys),
  '同 seed 分配结果一致（可复现）',
);
const other = pickPoses({ total: 4, seed: 999 });
check(
  JSON.stringify(other.map((p) => p.key)) !== JSON.stringify(keys),
  '不同 seed 分配结果不同',
);
check(
  POSE_VARIANTS.every((p) => p.visibility > 0),
  '每个档位都标注了正面可见度',
);
check(
  POSE_VARIANTS.every((p) => !p.key.startsWith('back')),
  '没有背身档位（种草信息不可见）',
);

console.log('\n[D] 字数');
console.log(`  固定姿态提示词：${cn(fixedPrompt)} 中文字`);
console.log(`  姿势池提示词：  ${cn(posePrompt)} 中文字`);
check(
  cn(posePrompt) <= cn(fixedPrompt) + 200,
  '姿势池模式的字数增幅控制在 200 字以内',
);

console.log(
  failures.length === 0
    ? '\nPOSE PROMPT OK'
    : `\nPOSE PROMPT FAILED（${failures.length} 项）\n${failures.join('\n')}`,
);
process.exit(failures.length === 0 ? 0 : 1);
