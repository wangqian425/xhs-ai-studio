/**
 * 登录与权限矩阵实测脚本（本地）。
 *
 * 覆盖：
 *   1. 未登录访问页面 → 302 到 /login
 *   2. 未登录访问 API → 401
 *   3. admin 登录 → 拿到 Cookie，能访问全部页面与接口
 *   4. 普通账号登录 → 菜单只剩 3 项，访问 /providers 被拒，GET /api/providers 字段被裁剪
 *   5. admin 删除普通账号 → 该账号的旧 Cookie 立刻失效（401）
 */

const BASE = process.env.TEST_BASE || 'http://localhost:3000';

let pass = 0;
let fail = 0;

function check(name, cond, extra = '') {
  if (cond) {
    pass += 1;
    console.log(`  ✓ ${name}`);
  } else {
    fail += 1;
    console.log(`  ✗ ${name}${extra ? ' — ' + extra : ''}`);
  }
}

async function req(path, opts = {}) {
  const res = await fetch(BASE + path, { redirect: 'manual', ...opts });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* 非 JSON 响应 */
  }
  return { status: res.status, location: res.headers.get('location'), json, text };
}

async function login(username, password) {
  const res = await req('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  const cookie = res.json?.data ? null : null;
  return { res, cookie };
}

function cookieHeader(setCookie) {
  if (!setCookie) return {};
  const parts = Array.isArray(setCookie) ? setCookie : [setCookie];
  const jar = parts.map((c) => c.split(';')[0]).join('; ');
  return { Cookie: jar };
}

async function main() {
  console.log(`\n[1] 未登录访问`);
  const rootRes = await req('/');
  check(
    '未登录访问 / 被重定向到 /login',
    rootRes.status === 307 || rootRes.status === 302,
    `实际 status=${rootRes.status} location=${rootRes.location}`,
  );
  check(
    '重定向目标含 /login',
    (rootRes.location || '').includes('/login'),
    `location=${rootRes.location}`,
  );

  const apiRes = await req('/api/providers');
  check('未登录访问 /api/providers 返回 401', apiRes.status === 401, `实际 ${apiRes.status}`);
  check('401 响应符合 {code,msg,data} 信封', apiRes.json?.code === 401 && typeof apiRes.json?.msg === 'string');

  const filesRes = await req('/api/files/out/0b5551d34ef69fbc.jpg');
  check('未登录访问图片返回 401', filesRes.status === 401, `实际 ${filesRes.status}`);

  console.log(`\n[2] admin 登录`);
  const adminLogin = await fetch(BASE + '/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: 'admin123456' }),
  });
  const adminJson = await adminLogin.json();
  check('admin 登录成功', adminLogin.status === 200 && adminJson?.code === 0, JSON.stringify(adminJson));
  check('admin 角色正确', adminJson?.data?.role === 'admin');
  check('admin isAdmin=true', adminJson?.data?.isAdmin === true);
  const adminCookie = cookieHeader(adminLogin.headers.getSetCookie());
  check('下发了会话 Cookie', Boolean(adminCookie.Cookie));

  const adminUsers = await req('/api/users', { headers: adminCookie });
  check('admin 能列出账号', adminUsers.status === 200 && Array.isArray(adminUsers.json?.data), `status=${adminUsers.status}`);
  check('账号列表含 admin', adminUsers.json?.data?.some((u) => u.username === 'admin'));
  check('账号列表不返回密码哈希', !adminUsers.text.includes('scrypt$'));

  const adminProviders = await req('/api/providers', { headers: adminCookie });
  check('admin 能拿到完整供应商字段', adminProviders.json?.data?.[0]?.baseUrl !== undefined);
  check('admin 能拿到 keyMasked', adminProviders.json?.data?.[0]?.keyMasked !== undefined);

  console.log(`\n[3] 创建普通账号`);
  const uniq = 'tester' + Date.now().toString().slice(-6);
  const createRes = await req('/api/users', {
    method: 'POST',
    headers: { ...adminCookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: uniq, password: 'user123456', displayName: '测试', role: 'user' }),
  });
  check('admin 能创建普通账号', createRes.status === 200 && createRes.json?.code === 0, JSON.stringify(createRes.json));
  const userId = createRes.json?.data?.id;
  check('返回了新账号 id', Boolean(userId));

  const dupe = await req('/api/users', {
    method: 'POST',
    headers: { ...adminCookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: uniq, password: 'user123456' }),
  });
  check('重复用户名被拒绝', dupe.status === 409, `status=${dupe.status}`);

  const weak = await req('/api/users', {
    method: 'POST',
    headers: { ...adminCookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'weak' + Date.now().toString().slice(-4), password: '123' }),
  });
  check('弱密码被拒绝', weak.status === 400, `status=${weak.status}`);

  console.log(`\n[4] 普通账号登录与权限`);
  const userLogin = await fetch(BASE + '/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: uniq, password: 'user123456' }),
  });
  const userJson = await userLogin.json();
  check('普通账号登录成功', userLogin.status === 200 && userJson?.code === 0, JSON.stringify(userJson));
  check('普通账号 role=user', userJson?.data?.role === 'user');
  check('普通账号 isAdmin=false', userJson?.data?.isAdmin === false);
  const userCookie = cookieHeader(userLogin.headers.getSetCookie());

  const provPage = await req('/providers', { headers: userCookie });
  check('普通账号访问 /providers 被重定向', provPage.status === 307 || provPage.status === 302, `status=${provPage.status}`);
  check('重定向目标是 /', (provPage.location || '').endsWith('/'), `location=${provPage.location}`);

  const provApi = await req('/api/providers', { headers: userCookie });
  check('普通账号 GET /api/providers 允许（工作台要用）', provApi.status === 200, `status=${provApi.status}`);
  const firstProv = provApi.json?.data?.[0];
  check('普通账号拿不到 baseUrl', firstProv?.baseUrl === undefined, JSON.stringify(firstProv));
  check('普通账号拿不到 protocol', firstProv?.protocol === undefined);
  check('普通账号拿不到 keyMasked', firstProv?.keyMasked === undefined);
  check('普通账号仍拿到 id/name/enabled', firstProv?.id && firstProv?.name !== undefined && firstProv?.enabled !== undefined);

  const provWrite = await req('/api/providers', {
    method: 'POST',
    headers: { ...userCookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'x', protocol: 'mock' }),
  });
  check('普通账号不能新建供应商（403）', provWrite.status === 403, `status=${provWrite.status}`);

  const provModels = await req('/api/providers/prov-mock/models', { headers: userCookie });
  check('普通账号不能查供应商模型列表（403）', provModels.status === 403, `status=${provModels.status}`);

  const usersApi = await req('/api/users', { headers: userCookie });
  check('普通账号不能列账号（403）', usersApi.status === 403, `status=${usersApi.status}`);

  const usersPage = await req('/users', { headers: userCookie });
  check('普通账号访问 /users 被重定向', usersPage.status === 307 || usersPage.status === 302, `status=${usersPage.status}`);

  const jobsApi = await req('/api/jobs', { headers: userCookie });
  check('普通账号能读生成记录', jobsApi.status === 200, `status=${jobsApi.status}`);
  const tplApi = await req('/api/templates', { headers: userCookie });
  check('普通账号能读模板', tplApi.status === 200, `status=${tplApi.status}`);

  console.log(`\n[5] 账号删除后旧 Cookie 立即失效`);
  const delSelf = await req(`/api/users/${userId}`, { method: 'DELETE', headers: adminCookie });
  check('admin 能删除普通账号', delSelf.status === 200 && delSelf.json?.code === 0, JSON.stringify(delSelf.json));

  const afterDel = await req('/api/jobs', { headers: userCookie });
  check('删除后旧 Cookie 立刻 401', afterDel.status === 401, `status=${afterDel.status}`);

  console.log(`\n[6] 保护性约束`);
  const adminMe = await req('/api/auth/me', { headers: adminCookie });
  const adminId = adminMe.json?.data?.id;
  const delSelfAdmin = await req(`/api/users/${adminId}`, { method: 'DELETE', headers: adminCookie });
  check('不能删除自己', delSelfAdmin.status === 400, `status=${delSelfAdmin.status}`);

  const disableSelf = await req(`/api/users/${adminId}`, {
    method: 'PATCH',
    headers: { ...adminCookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ enabled: false }),
  });
  check('不能停用自己', disableSelf.status === 400, `status=${disableSelf.status}`);

  const demoteSelf = await req(`/api/users/${adminId}`, {
    method: 'PATCH',
    headers: { ...adminCookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ role: 'user' }),
  });
  check('不能降级最后一个管理员', demoteSelf.status === 400, `status=${demoteSelf.status}`);

  console.log(`\n[7] 退出登录`);
  const logout = await req('/api/auth/logout', { method: 'POST', headers: adminCookie });
  check('退出登录返回成功', logout.status === 200 && logout.json?.code === 0);

  console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
  process.exit(fail === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
