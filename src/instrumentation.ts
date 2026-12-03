// Next 启动钩子：server 进程起来后启动采集器（唯一入口）
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;   // 只在 server 运行时启动，边缘/构建期跳过
  const [{ getDb }, { startCollector, registerOnce }, { initToken }, { startGeekAutoLogin }] =
    await Promise.all([
      import('@/lib/db'),
      import('@/collector/scheduler'),
      import('@/lib/auth'),
      import('@/collector/geek/autologin'),
    ]);
  const db = getDb();     // 先建库并注入运行时配置，initToken 才能读到设置页保存的令牌
  initToken();            // 生成访问令牌并打进容器日志（写接口认证）
  registerOnce('__ab_collector', () => startCollector(db));
  startGeekAutoLogin();   // 断线自动用云端授权取码重连（无授权文件时退回人工输码）
}
