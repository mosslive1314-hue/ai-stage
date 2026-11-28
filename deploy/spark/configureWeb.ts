import { resolve } from "node:path";
import { mkdir, readFile, writeAtomic } from "../../vendor/Toonflow-app-master/packages/file/src/index";
import { createMultiTenant, adminAccountSchema, passwordSchema } from "../../vendor/Toonflow-app-master/packages/multiTenant/auth";

const input = JSON.parse(await Bun.stdin.text());
if (typeof input.dataDirectory !== "string" || !input.dataDirectory.startsWith("/")) throw new Error("需要节点绝对数据目录");
if (!Array.isArray(input.users) || input.users.length < 1 || input.users.length > 10) throw new Error("需要明确的创作账号列表");
const names = new Set<string>();
for (const account of [input.admin, ...input.users]) {
  const name = adminAccountSchema.parse(account?.userName), key = name.toLowerCase();
  passwordSchema.parse(account?.password);
  if (names.has(key)) throw new Error("账号名称不能重复");
  names.add(key);
}
const directory = resolve(input.dataDirectory), auth = createMultiTenant(directory);
await mkdir(directory, { recursive: true, mode: 0o700 });
if (await auth.isConfigured()) throw new Error("账号库已配置；拒绝重复初始化或覆盖密码");
await auth.setup(input.admin.userName, input.admin.password);
await auth.setRegistrationEnabled(false);
const users = [];
for (const account of input.users) {
  const user = await auth.createUser(account.userName, account.password);
  await auth.writeUserSettings(user.id, { helloCompleted: true }, 0);
  users.push({ id: user.id, userName: user.userName });
}
const path = resolve(directory, "settings.json");
let settings: Record<string, any>;
try { settings = JSON.parse(await readFile(path, "utf8")); }
catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; settings = {}; }
settings.settings = { ...settings.settings, multiTenantEnabled: true };
await writeAtomic(path, JSON.stringify(settings), { mode: 0o600 });
console.log(JSON.stringify({ configured: true, registrationEnabled: false, users }));
