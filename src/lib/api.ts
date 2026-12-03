import { NextResponse } from 'next/server';

/**
 * 统一 API 响应信封。
 * 所有接口都返回 { code, msg, data }：
 *   code = 0   表示成功，msg 是给运营看的一句话说明，data 是业务数据
 *   code != 0  表示失败，HTTP 状态码同时保持语义化（400/404/500…）
 * 前端 client 层据此统一弹轻提示，业务代码不用各写一遍错误处理。
 */
export type ApiEnvelope<T = unknown> = {
  code: number;
  msg: string;
  data: T;
};

/** 成功响应 */
export function ok<T>(data: T, msg = '操作成功', status = 200): NextResponse<ApiEnvelope<T>> {
  return NextResponse.json({ code: 0, msg, data }, { status });
}

/** 失败响应 */
export function fail<T = null>(
  msg: string,
  status = 400,
  data: T = null as T,
): NextResponse<ApiEnvelope<T>> {
  return NextResponse.json({ code: status, msg, data }, { status });
}
