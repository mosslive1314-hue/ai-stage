import { resolve } from "node:path";
import { randomBytes } from "node:crypto";
import { mkdir, writeAtomic } from "../../vendor/Toonflow-app-master/packages/file/src/index";
import { createMultiTenant, adminAccountSchema } from "../../vendor/Toonflow-app-master/packages/multiTenant/auth";

// Run on the node as its owner; credentials remain in a private runtime file.
const input = JSON.parse(await Bun.stdin.text());
if (typeof input.dataDirectory !== "string" || !input.dataDirectory.startsWith("/")) throw new Error("需要节点绝对数据目录");
const directory = resolve(input.dataDirectory), userName = adminAccountSchema.parse(input.userName);
if (userName !== "stageReviewer") throw new Error("此入口仅用于独立评审账号");
const auth = createMultiTenant(directory);
if (!await auth.isConfigured()) throw new Error("现有账号库尚未配置");
if (await auth.getRegistrationEnabled()) throw new Error("请先关闭公开注册");
const existing = await auth.listUsers({ search: userName, page: 1, pageSize: 100, status: "all" });
if (existing.items.some(user => user.userName.toLowerCase() === userName.toLowerCase())) throw new Error("评审账号已存在；拒绝覆盖密码或数据");
const password = randomBytes(24).toString("base64url");
const privateDirectory = resolve(directory, "private");
await mkdir(privateDirectory, { recursive: true, mode: 0o700 });
const credentialPath = resolve(privateDirectory, "reviewerProvision.json");
await writeAtomic(credentialPath, JSON.stringify({ userName, password }), { exclusive: true, mode: 0o600 });
const user = await auth.createUser(userName, password);
await auth.writeUserSettings(user.id, { helloCompleted: true }, 0);
await mkdir(resolve(directory, "multiTenant/workspaces", user.id), { recursive: true, mode: 0o700 });
console.log(JSON.stringify({ id: user.id, userName: user.userName, credentialPath, role: "user", registrationEnabled: false }));
