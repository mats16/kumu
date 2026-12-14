// Google のトークン。gcloud もほかの Google のスキルも要らない。
// 順は、環境変数 GOOGLE_OAUTH_ACCESS_TOKEN、なければ authorized_user の認証情報の JSON（GOOGLE_APPLICATION_CREDENTIALS、なければ gcloud の ADC のファイル）の refresh_token。
import { existsSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { defaultFetch, TIMEOUT, type Fetch } from "./net.ts";

/** API がエラーを返した。メッセージは状態コード・URL・返ってきた本文。 */
export class ApiError extends Error {
  override name = "ApiError";
}

export const ADC = "~/.config/gcloud/application_default_credentials.json";
export const SCOPES = ["https://www.googleapis.com/auth/drive", "https://www.googleapis.com/auth/presentations",
  "https://www.googleapis.com/auth/documents", "https://www.googleapis.com/auth/cloud-platform"]; // cloud-platform は quota project のヘッダーに要る
export const LOGIN = `gcloud auth application-default login --scopes="${SCOPES.join(",")}"`; // 認証情報の JSON を作るとき（1 回だけ）

const expand = (p: string) => (p === "~" || p.startsWith("~/") ? join(homedir(), p.slice(1)) : p);

/** authorized_user の認証情報の JSON。GOOGLE_APPLICATION_CREDENTIALS があればそれ、なければ gcloud の ADC のファイル。 */
export const credentialsPath = (): string => expand(process.env.GOOGLE_APPLICATION_CREDENTIALS || ADC);

/** 利用者の quota project。明示した環境変数を、ADC の値より先に使う。 */
export function quotaProject(): string | undefined {
  if (process.env.GOOGLE_CLOUD_QUOTA_PROJECT) return process.env.GOOGLE_CLOUD_QUOTA_PROJECT;
  const p = credentialsPath();
  if (!existsSync(p) || !statSync(p).isFile()) return undefined;
  // 明示したアクセストークンで呼ぶとき、壊れた任意の ADC は使わない。
  try {
    const v = JSON.parse(readFileSync(p, "utf8")).quota_project_id;
    return typeof v === "string" && v ? v : undefined;
  } catch { return undefined; }
}

/** authorized_user の refresh_token で、アクセストークンを取る。 */
export async function refresh(creds: Record<string, unknown>, fetchFn: Fetch = defaultFetch): Promise<string> {
  if (creds.type !== "authorized_user") {
    throw new ApiError(`Unsupported credential type ${creds.type ?? "None"}. Use authorized_user or set GOOGLE_OAUTH_ACCESS_TOKEN for a service account`);
  }
  const body = new URLSearchParams({ client_id: String(creds.client_id), client_secret: String(creds.client_secret), refresh_token: String(creds.refresh_token), grant_type: "refresh_token" });
  const r = await fetchFn("https://oauth2.googleapis.com/token", {
    method: "POST", body: body.toString(), headers: { "Content-Type": "application/x-www-form-urlencoded" }, timeout: TIMEOUT, signal: AbortSignal.timeout(TIMEOUT * 1000),
  });
  if (!r.ok) throw new ApiError(`Could not obtain a token (${r.status}). Recreate the credentials: ${LOGIN}\n${(await r.text()).slice(0, 500)}`);
  return (await r.json() as { access_token: string }).access_token;
}

/** 認証情報の JSON（credentialsPath）から取る。 */
export async function fileToken(fetchFn: Fetch = defaultFetch): Promise<string> {
  const p = credentialsPath();
  if (!existsSync(p) || !statSync(p).isFile()) throw new ApiError(`Google credentials not found at ${p}. Create them with ${LOGIN}`);
  return refresh(JSON.parse(readFileSync(p, "utf8")), fetchFn);
}
