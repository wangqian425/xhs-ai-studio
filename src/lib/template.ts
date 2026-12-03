export type TemplateVariable = {
  key: string;
  label: string;
  type: "text" | "select" | "number";
  default?: string | number;
  options?: string[];
};

export type TemplateSection = {
  id: string;
  label: string;
  enabled?: boolean;
  text: string;
};

export type ImageTemplateContent = {
  sections: TemplateSection[];
  negative?: string;
  refPlan?: { role: string; priority: number }[];
  enhancePrompt?: boolean;
};

export type CopyTemplateContent = {
  title: string;
  body: string;
  tags: string;
  limits?: { title?: number; body?: number };
  forbiddenCheck?: boolean;
};

/**
 * 把模板提示词与本次额外提示词拼在一起。
 * 模板提示词在前，额外提示词在后，空段落自动跳过。
 */
export function mergePrompt(
  templatePrompt: string,
  extraPrompt: string,
): string {
  return [templatePrompt, extraPrompt]
    .map((t) => (t ?? "").trim())
    .filter(Boolean)
    .join("\n\n");
}

/**
 * 合并负面词：模板负面词 + 本次负面词，去重后用逗号连接。
 */
export function mergeNegative(
  templateNegative: string,
  extraNegative: string,
): string {
  const parts = [templateNegative, extraNegative]
    .flatMap((t) => (t ?? "").split(/[,\n]/))
    .map((t) => t.trim())
    .filter(Boolean);
  return Array.from(new Set(parts)).join(", ");
}

export type RefAsset = { role: string; url: string; name?: string };

export const ROLE_LABEL: Record<string, string> = {
  product: "商品图",
  look: "穿搭参考图",
  bg_ref: "背景参考图",
  style_ref: "风格参考图",
  model_ref: "模特参考图",
};

export type RenderResult = {
  prompt: string;
  negative: string;
  /** 按优先级排序后的参考图清单 */
  refList: RefAsset[];
  /** 被丢弃的参考图（超出供应商上限） */
  droppedRefs: RefAsset[];
};

/**
 * 渲染图像模板。占位符：
 *   {var:key}       模板变量
 *   {ref:role}      该角色第 1 张参考图
 *   {ref:role:n}    该角色第 n 张参考图
 *   {aspect}        画幅
 */
export function renderImageTemplate(
  content: ImageTemplateContent,
  vars: Record<string, string | number>,
  refs: RefAsset[],
  runtime: { aspect?: string } = {},
): RenderResult {
  const byRole = new Map<string, RefAsset[]>();
  for (const ref of refs) {
    if (!byRole.has(ref.role)) byRole.set(ref.role, []);
    byRole.get(ref.role)!.push(ref);
  }

  const plan = [...(content.refPlan ?? [])].sort(
    (a, b) => a.priority - b.priority,
  );
  const refList: RefAsset[] = [];
  const seen = new Set<string>();
  for (const item of plan) {
    for (const ref of byRole.get(item.role) ?? []) {
      const key = `${ref.role}|${ref.url}`;
      if (seen.has(key)) continue;
      seen.add(key);
      refList.push(ref);
    }
  }
  // 未在 refPlan 中声明的角色，追加在末尾
  for (const ref of refs) {
    if (!plan.some((p) => p.role === ref.role) && !refList.includes(ref))
      refList.push(ref);
  }

  const indexOf = new Map<string, number>();
  refList.forEach((ref, i) => {
    const key = `${ref.role}|${ref.url}`;
    if (!indexOf.has(key)) indexOf.set(key, i + 1);
  });

  const text = (content.sections ?? [])
    .filter((s) => s.enabled !== false)
    .map((s) => `- ${s.text}`)
    .join("\n");

  const prompt = replacePlaceholders(text, vars, {
    aspect: runtime.aspect ?? "3:4",
    resolveRef: (role, n) => {
      const list = byRole.get(role) ?? [];
      const ref = list[n - 1];
      if (!ref) return `（${ROLE_LABEL[role] ?? role}缺失）`;
      const global = indexOf.get(`${role}|${ref.url}`) ?? n;
      return `${ROLE_LABEL[role] ?? role}${global}`;
    },
  });

  const negative = replacePlaceholders(content.negative ?? "", vars, {
    aspect: runtime.aspect ?? "3:4",
    resolveRef: () => "",
  });

  return { prompt, negative, refList, droppedRefs: [] };
}

/** 渲染文案模板 */
export function renderCopyTemplate(
  content: CopyTemplateContent,
  vars: Record<string, string | number>,
  runtime: {
    aspect?: string;
    sku?: string;
    productName?: string;
    items?: string;
  } = {},
): {
  title: string;
  body: string;
  tags: string;
  limits: { title: number; body: number };
} {
  const resolveRef = (_role: string, _n: number) => "";
  const title = replacePlaceholders(content.title, vars, {
    ...runtime,
    resolveRef,
  });
  const body = replacePlaceholders(content.body, vars, {
    ...runtime,
    resolveRef,
  });
  const tags = replacePlaceholders(content.tags, vars, {
    ...runtime,
    resolveRef,
  });
  return {
    title,
    body,
    tags,
    limits: {
      title: content.limits?.title ?? 20,
      body: content.limits?.body ?? 800,
    },
  };
}

function replacePlaceholders(
  input: string,
  vars: Record<string, string | number>,
  ctx: {
    aspect?: string;
    sku?: string;
    productName?: string;
    items?: string;
    resolveRef: (role: string, n: number) => string;
  },
): string {
  return input.replace(/\{([^}]+)\}/g, (full, raw: string) => {
    const token = raw.trim();
    if (token.startsWith("var:")) {
      const key = token.slice(4).trim();
      const v = vars[key];
      return v === undefined || v === null || v === ""
        ? `（${key}）`
        : String(v);
    }
    if (token.startsWith("ref:")) {
      const rest = token.slice(4).trim();
      const [role, nStr] = rest.split(":");
      const n = Number(nStr ?? "1");
      return ctx.resolveRef(role, Number.isFinite(n) ? n : 1);
    }
    if (token === "aspect") return ctx.aspect ?? "3:4";
    if (token === "sku") return ctx.sku ?? "";
    if (token === "product_name") return ctx.productName ?? "";
    if (token === "items") return ctx.items ?? "这套";
    return full;
  });
}

/** 变量默认值 */
export function defaultVars(
  variables: TemplateVariable[],
): Record<string, string | number> {
  const out: Record<string, string | number> = {};
  for (const v of variables ?? []) out[v.key] = v.default ?? "";
  return out;
}
