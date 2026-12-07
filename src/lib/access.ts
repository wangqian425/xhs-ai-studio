/**
 * 访问控制策略（纯函数，edge-safe）。
 *
 * middleware 与 API 路由共用同一份判定，
 * 避免「前端藏了入口、后端忘了拦」这种漏口。
 *
 * 角色矩阵：
 *   admin —— 工作台 / 生成记录 / 模板 / 生图供应商 / 用户管理
 *   user  —— 工作台 / 生成记录 / 模板（不能看供应商、不能管账号）
 */

/** 无需登录即可访问的路径 */
export const PUBLIC_PATHS = ['/login', '/api/auth/login'];

/** 管理员专属的页面前缀 */
const ADMIN_PAGES = ['/users', '/providers'];

/** 管理员专属的 API 前缀 */
const ADMIN_APIS = ['/api/users', '/api/providers'];

export function isPublicPath(pathname: string): boolean {
  return PUBLIC_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

export function isApiPath(pathname: string): boolean {
  return pathname.startsWith('/api/');
}

/**
 * 这个路径是否必须是管理员。
 *
 * 例外：GET /api/providers 普通账号也要能读 ——
 * 工作台要列供应商让人选，否则普通账号没法发起生成。
 * 但只给「id/name/enabled/isDefault/hasKey」这几个下拉要用的字段，
 * 敏感信息（baseUrl、协议、Key 掩码）在路由里按角色裁掉。
 */
export function isAdminOnlyPath(pathname: string, method: string): boolean {
  // API 路径
  for (const p of ADMIN_APIS) {
    if (pathname === p || pathname.startsWith(`${p}/`)) {
      if (p === '/api/providers' && pathname === '/api/providers' && method === 'GET') {
        return false;
      }
      return true;
    }
  }
  // 页面路径
  for (const p of ADMIN_PAGES) {
    if (pathname === p || pathname.startsWith(`${p}/`)) return true;
  }
  return false;
}
