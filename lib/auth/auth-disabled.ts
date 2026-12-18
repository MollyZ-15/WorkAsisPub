/**
 * 免登录模式判定:未配置 AUTH_PASSWORD_HASH 即开放访问(自建自用场景),
 * 所有请求视为 owner。单独成模块是因为调用方(设置页等)只需要这个布尔值,
 * 不该为此把整个 next-auth 拖进自己的模块图。
 */
export const authDisabled = !process.env.AUTH_PASSWORD_HASH;
