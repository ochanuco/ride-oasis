import type { DistributorEnv } from "./env.ts";
import { GATUS_KEY } from "./env.ts";
import { pushGatus } from "./gatus.ts";
import { doneChunks, readState } from "./state.ts";

// 同じ batch の中で pending_version が自分のものかを見るので、別の配布に切り替わった後や 2 回目の呼び出しは何も変えない
const STILL_PENDING = "EXISTS (SELECT 1 FROM meta WHERE key = 'pending_version' AND value = ?1)";

// すべての chunk がそろっていれば、古い行を消してバージョンを進める。進めたときだけ true
export async function finalizeIfComplete(env: DistributorEnv, version: string, now: Date = new Date()): Promise<boolean> {
	const { pending } = await readState(env.DB);
	if (!pending || pending.version !== version) return false;
	if ((await doneChunks(env.DB, version)).length < pending.chunks) return false;

	const results = await env.DB.batch([
		env.DB.prepare(`DELETE FROM supply_points WHERE sync_version != ?1 AND ${STILL_PENDING}`).bind(version),
		env.DB
			.prepare(
				`INSERT INTO meta (key, value) SELECT 'current_version', ?1 WHERE ${STILL_PENDING}
				 ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
			)
			.bind(version),
		env.DB.prepare(`DELETE FROM sync_chunks WHERE version = ?1 AND ${STILL_PENDING}`).bind(version),
		env.DB
			.prepare(`DELETE FROM meta WHERE key IN ('pending_chunks', 'pending_count', 'pending_started_at') AND ${STILL_PENDING}`)
			.bind(version),
		env.DB.prepare("DELETE FROM meta WHERE key = 'pending_version' AND value = ?1").bind(version),
	]);
	if (!results[1] || results[1].meta.changes === 0) return false;

	const startedAt = Date.parse(pending.startedAt);
	try {
		await pushGatus(
			env.GATUS_URL,
			GATUS_KEY,
			env.GATUS_TOKEN,
			{ clientId: env.CF_ACCESS_CLIENT_ID, clientSecret: env.CF_ACCESS_CLIENT_SECRET },
			{ success: true, durationMs: Number.isNaN(startedAt) ? 0 : now.getTime() - startedAt },
		);
	} catch (e) {
		// バージョンはもう進んでいて再試行しても push し直せないので、ログに残して続ける。push が途絶えれば Gatus 側の期限切れで気づける
		console.error(`gatus push failed after distributing ${version} (${pending.count} rows): ${e instanceof Error ? e.message : String(e)}`);
	}
	console.log(`distributed ${version}: ${pending.count} rows`);
	return true;
}
