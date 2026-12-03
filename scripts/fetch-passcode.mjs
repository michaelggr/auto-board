// 从米家云端取一次性中枢登录码与网关地址（由看板常驻进程按需调用，不在 Next 打包内）
// 依赖文件：/data/mijia-auth.json（一次性扫码授权后保存，含账号云端凭证）
import { createCloudTransport } from '@eyaeya/xgg-core';

const authFile = process.env.MIJIA_AUTH_FILE || '/data/mijia-auth.json';
const did = process.env.MIJIA_GATEWAY_DID || '1184711570';

try {
  const transport = createCloudTransport({ authFile, timeoutMs: 15_000 });
  const path = `/home/rpc/${encodeURIComponent(did)}`;

  // 登录码必须拿到，否则本次自动登录直接失败
  const passcodeRes = await transport.request(path, {
    method: 'miIO.get_central_link_passcode',
    params: [],
  });
  const passcode = String(passcodeRes?.passcode ?? '');
  if (!/^\d{6}$/.test(passcode)) {
    console.error('cloud returned no valid passcode');
    process.exit(2);
  }

  // 网关地址同样由云端下发；取不到不阻塞登录码，调用方可回退 GATEWAY_URL
  let url = '';
  try {
    const urlRes = await transport.request(path, {
      method: 'miIO.get_autowebconfig_url',
      params: [],
    });
    url = String(urlRes?.url ?? '');
  } catch { /* 忽略：仍可用手动配置的 GATEWAY_URL */ }

  // 只输出 JSON，交由父进程解析
  process.stdout.write(JSON.stringify({ passcode, url }));
} catch (err) {
  console.error(String(err).slice(0, 300));
  process.exit(1);
}
