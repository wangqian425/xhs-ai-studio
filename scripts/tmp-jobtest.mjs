const r = await fetch("http://localhost:3000/api/jobs", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({
    providerId: "prov-volc-seedream",
    templateId: "tpl-korean-mirror",
    name: "验证报错信息",
    count: 1,
  }),
});
const { id } = await r.json();
console.log("job", id);

for (let i = 0; i < 20; i++) {
  await new Promise((r) => setTimeout(r, 1500));
  const j = await (await fetch(`http://localhost:3000/api/jobs/${id}`)).json();
  if (j.status === "succeeded" || j.status === "failed") {
    console.log("status:", j.status);
    console.log("error.message:", j.error?.message);
    break;
  }
}
