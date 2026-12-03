// 米家中枢云端授权：扫码登录 / 等待完成 / 查询状态 / 登出
// 由 Next 服务端以子进程调用（xgg-core 是 ESM，避免打进 Next bundle）
import { cloudLoginStart, cloudLoginComplete, cloudStatus, cloudLogout } from '@eyaeya/xgg-core';

const authFile = process.env.MIJIA_AUTH_FILE || '/data/mijia-auth.json';
const action = process.argv[2] || 'status';

try {
  let result;
  if (action === 'start') {
    // restart=1 时丢弃旧的待授权状态，重新生成二维码
    result = await cloudLoginStart({ authFile, restart: process.env.MIJIA_RESTART === '1' });
  } else if (action === 'complete') {
    // 单次有界轮询；前端负责串行重试
    result = await cloudLoginComplete({ authFile, waitMs: Number(process.env.MIJIA_WAIT_MS || 8000) });
  } else if (action === 'logout') {
    await cloudLogout({ authFile });
    result = { authenticated: false };
  } else {
    result = await cloudStatus({ authFile });
  }
  process.stdout.write(JSON.stringify(result));
} catch (err) {
  console.error(String(err).slice(0, 300));
  process.exit(1);
}
