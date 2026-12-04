// 端到端冒烟测试（当前 API 版：模板 / 供应商 / 任务 / 笔记）
// 全程使用「演示 · 本地占位图」供应商，不需要任何外部 Key
// 用法：先启动 `npm run dev` 与 `npm run worker`，再执行 `npm run smoke`
const BASE = process.env.BASE_URL ?? "http://localhost:3000";

/**
 * 所有接口统一返回信封 { code, msg, data }。
 * 这里把 data 拆出来，失败时把 msg 一并带出来，方便排查。
 */
async function j(path, init) {
  const res = await fetch(BASE + path, init);
  const text = await res.text();
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = { msg: text.slice(0, 300) };
  }
  const env =
    body && typeof body === "object" && "data" in body
      ? body
      : { code: res.ok ? 0 : res.status, msg: "", data: body };
  return { status: res.status, code: env.code, msg: env.msg, data: env.data };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const main = async () => {
  const templates = await j("/api/templates");
  console.log(
    "1. 模板列表 →",
    templates.status,
    (templates.data ?? []).map((t) => t.name).join(" / "),
  );

  const providers = await j("/api/providers");
  console.log(
    "2. 供应商列表 →",
    providers.status,
    (providers.data ?? [])
      .map((p) => `${p.name}${p.hasKey ? "" : "(无Key)"}${p.isDefault ? "(默认)" : ""}`)
      .join(" / "),
  );

  const tpl = (templates.data ?? [])[0];
  const prov =
    (providers.data ?? []).find((p) => p.protocol === "mock") ??
    (providers.data ?? [])[0];
  if (!tpl || !prov)
    throw new Error("缺少模板或供应商，请先执行 npm run db:seed");

  // 设为默认供应商 / 默认模板，验证工作台能自动选中
  const setProvDefault = await j(`/api/providers/${prov.id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ isDefault: true }),
  });
  console.log("3. 设为默认供应商 →", setProvDefault.status, setProvDefault.msg);

  const setTplDefault = await j(`/api/templates/${tpl.id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ isDefault: true }),
  });
  console.log("4. 设为默认模板 →", setTplDefault.status, setTplDefault.msg);

  const afterDefault = await j("/api/templates");
  console.log(
    "5. 默认模板唯一性 →",
    (afterDefault.data ?? []).filter((t) => t.isDefault).length,
    "个默认模板",
  );

  const form = new FormData();
  const { default: sharp } = await import("sharp");
  const png = await sharp({
    create: {
      width: 600,
      height: 800,
      channels: 3,
      background: { r: 210, g: 190, b: 180 },
    },
  })
    .png()
    .toBuffer();
  form.append("file", new Blob([png], { type: "image/png" }), "product-1.png");
  form.append("role", "product");
  const up = await j("/api/uploads", { method: "POST", body: form });
  console.log(
    "6. 上传产品图 →",
    up.status,
    up.msg || `${(up.data?.assets ?? []).length} 张`,
  );
  const assetIds = (up.data?.assets ?? []).map((a) => a.id);

  const created = await j("/api/jobs", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      providerId: prov.id,
      templateId: tpl.id,
      name: "冒烟测试-对镜自拍",
      count: 2,
      extraPrompt: "背景是落地窗前的室内空间",
      assetIds,
    }),
  });
  console.log("7. 创建任务 →", created.status, created.msg, created.data?.id);
  const jobId = created.data?.id;

  console.log("8. 等待 worker 处理…");
  let job = null;
  for (let i = 0; i < 30; i++) {
    await sleep(2000);
    const detail = await j(`/api/jobs/${jobId}`);
    job = detail.data;
    if (job?.status === "succeeded" || job?.status === "failed") break;
  }
  console.log(
    "9. 任务状态 →",
    job?.status,
    job?.error?.message ? `错误: ${job.error.message}` : "",
  );
  console.log(
    "10. 模板名快照 →",
    job?.template?.name ?? job?.templateName ?? "（无）",
  );
  console.log(
    "11. 成片数量 →",
    (job?.assets ?? []).filter((a) => a.role === "output").length,
    "张",
  );

  // 11.5 成片文件必须能直接访问（覆盖「服务器上看不到图片」这个问题：
  // web 与 worker 的存储目录不一致时，这里会返回 404）
  const firstOutput = (job?.assets ?? []).find((a) => a.role === "output");
  if (firstOutput?.url) {
    const fileRes = await fetch(BASE + firstOutput.url);
    console.log(
      "11.5 成片文件可访问 →",
      fileRes.status,
      fileRes.headers.get("content-type") ?? "",
    );
  } else {
    console.log("11.5 成片文件可访问 → 跳过（没有成片）");
  }

  // 11.6 同一批产品图要能反复生成：再创建一个任务，
  // 第一个任务里的产品图不能被「搬走」
  const second = await j("/api/jobs", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      providerId: prov.id,
      templateId: tpl.id,
      name: "冒烟测试-复用同一批产品图",
      count: 1,
      assetIds,
    }),
  });
  const secondId = second.data?.id;
  let secondJob = null;
  for (let i = 0; i < 30; i++) {
    await sleep(2000);
    const detail = await j(`/api/jobs/${secondId}`);
    secondJob = detail.data;
    if (secondJob?.status === "succeeded" || secondJob?.status === "failed") break;
  }
  const firstProducts = (job?.assets ?? []).filter((a) => a.role === "product").length;
  const secondProducts = (secondJob?.assets ?? []).filter((a) => a.role === "product").length;
  console.log(
    "11.6 复用同一批产品图 →",
    `任务1 产品图 ${firstProducts} 张`,
    `任务2 产品图 ${secondProducts} 张`,
    `（期望都是 1 张）`,
  );

  console.log(
    "12. 笔记 →",
    job?.note
      ? `${job.note.title} | 标签: ${job.note.tags.join(" ")}`
      : "（无）",
  );

  const list = await j("/api/jobs");
  console.log("13. 任务列表 →", list.status, `${(list.data ?? []).length} 条`);

  const html = await fetch(`${BASE}/`);
  const body = await html.text();
  console.log(
    "14. 首页 / →",
    html.status,
    "含标题:",
    body.includes("新建生成任务"),
  );

  const tplHtml = await fetch(`${BASE}/templates`);
  console.log("15. 页面 /templates →", tplHtml.status);

  const recordsHtml = await fetch(`${BASE}/records`);
  console.log("16. 页面 /records →", recordsHtml.status);

  const detailHtml = await fetch(`${BASE}/records/${jobId}`);
  console.log("17. 页面 /records/:id →", detailHtml.status);

  // 笔记可编辑 + 可保存
  if (job?.note) {
    const patched = await j(`/api/notes/${job.note.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: `${job.note.title}（已改）` }),
    });
    console.log("18. 编辑笔记 →", patched.status, patched.msg, patched.data?.title);
  }

  // 模板删除：新建一个临时模板，删除后应 404
  const temp = await j("/api/templates", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "冒烟测试-待删除模板", prompt: "测试用" }),
  });
  const tempId = temp.data?.id;
  const del = await j(`/api/templates/${tempId}`, { method: "DELETE" });
  console.log("19. 删除模板 →", del.status, del.msg);
  const delAgain = await j(`/api/templates/${tempId}`, { method: "DELETE" });
  console.log("20. 重复删除 →", delAgain.status, delAgain.msg);

  // 系统模板不能删
  const sysTpl = (templates.data ?? []).find((t) => t.isSystem);
  if (sysTpl) {
    const delSys = await j(`/api/templates/${sysTpl.id}`, { method: "DELETE" });
    console.log("21. 删除系统模板 →", delSys.status, delSys.msg);
  }

  // 取消默认
  const unset = await j(`/api/providers/${prov.id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ isDefault: false }),
  });
  console.log("22. 取消默认供应商 →", unset.status, unset.msg);

  if (job?.status !== "succeeded") {
    console.log("SMOKE FAILED：任务没有成功");
    process.exit(1);
  }

  // 断言 1：成片文件必须能直接 GET 到（web 与 worker 目录不一致时会 404）
  if (firstOutput?.url) {
    const fileRes = await fetch(BASE + firstOutput.url);
    if (fileRes.status !== 200) {
      console.log(`SMOKE FAILED：成片文件访问返回 ${fileRes.status}（${firstOutput.url}）`);
      process.exit(1);
    }
  }

  // 断言 2：同一批产品图可以反复生成，且每个任务都保留自己的产品图
  if (firstProducts !== 1 || secondProducts !== 1) {
    console.log(
      `SMOKE FAILED：产品图快照不正确（任务1 ${firstProducts} 张 / 任务2 ${secondProducts} 张，期望各 1 张）`,
    );
    process.exit(1);
  }

  console.log("SMOKE OK");
};

main().catch((e) => {
  console.error("SMOKE FAILED", e);
  process.exit(1);
});
