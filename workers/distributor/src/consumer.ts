import { runQuery } from "./bigquery.ts";
import type { DistributeMessage, DistributorEnv } from "./env.ts";
import { CHUNK_SIZE, DLQ_NAME, GATUS_KEY } from "./env.ts";
import { finalizeIfComplete } from "./finalize.ts";
import { pushGatus } from "./gatus.ts";
import { fetchGoogleAccessToken } from "./google.ts";
import { martTable, readState } from "./state.ts";

const RETRY_DELAY_SECONDS = 60;

type MartRow = {
	supply_point_id: string;
	chain: string;
	store_id: string;
	name: string;
	address: string | null;
	detail_url: string | null;
	lat: number;
	lng: number;
	open_24h: boolean | null;
	hours: { day: string; open: string; close: string }[] | null;
	hours_note: string | null;
	closure_note: string | null;
	parking: boolean | null;
	accessible_toilet: boolean | null;
	atm: boolean | null;
	eat_in: boolean | null;
	status: string;
	first_seen_at: string | null;
	last_seen_at: string | null;
	closed_detected_at: string | null;
	mart_version: string;
};

const COLUMNS = [
	"supply_point_id",
	"chain",
	"store_id",
	"name",
	"address",
	"detail_url",
	"lat",
	"lng",
	"open_24h",
	"hours",
	"hours_note",
	"closure_note",
	"parking",
	"accessible_toilet",
	"atm",
	"eat_in",
	"status",
	"first_seen_at",
	"last_seen_at",
	"closed_detected_at",
	"mart_version",
] as const;

const flag = (v: boolean | null) => (v === null ? null : v ? 1 : 0);

// BigQuery のテーブルは NULL の配列を持てず、hours のない店舗は空の配列で届くので NULL に戻す
function toD1(r: MartRow): Record<(typeof COLUMNS)[number], unknown> {
	return {
		...r,
		open_24h: flag(r.open_24h),
		hours: r.hours && r.hours.length > 0 ? JSON.stringify(r.hours) : null,
		parking: flag(r.parking),
		accessible_toilet: flag(r.accessible_toilet),
		atm: flag(r.atm),
		eat_in: flag(r.eat_in),
	};
}

const UPSERT_SQL = `INSERT INTO supply_points (${COLUMNS.join(", ")}, sync_version)
VALUES (${COLUMNS.map((_, i) => `?${i + 1}`).join(", ")}, ?${COLUMNS.length + 1})
ON CONFLICT (supply_point_id) DO UPDATE SET
${[...COLUMNS.filter((c) => c !== "supply_point_id"), "sync_version"].map((c) => `${c} = excluded.${c}`).join(", ")}`;

export async function handleChunk(env: DistributorEnv, message: Message<DistributeMessage>): Promise<void> {
	const { version, chunk } = message.body;
	try {
		const { pending } = await readState(env.DB);
		// 配布が捨てられたか終わっている。残りは次の cron が判断する
		if (!pending || pending.version !== version || chunk >= pending.chunks) {
			message.ack();
			return;
		}

		const token = await fetchGoogleAccessToken(env.GCP_SERVICE_ACCOUNT_KEY);
		const lines = await runQuery(
			token,
			env.BQ_PROJECT_ID,
			env.BQ_LOCATION,
			`SELECT TO_JSON_STRING(t) FROM (
				SELECT ${COLUMNS.join(", ")} FROM ${martTable(env)}
				WHERE mart_version = @v ORDER BY supply_point_id LIMIT ${CHUNK_SIZE} OFFSET @offset
			) AS t`,
			[
				{ name: "v", type: "STRING", value: version },
				{ name: "offset", type: "INT64", value: String(chunk * CHUNK_SIZE) },
			],
		);
		const rows = lines.map((l) => JSON.parse(l) as MartRow);
		const expected = Math.min(CHUNK_SIZE, pending.count - chunk * CHUNK_SIZE);
		// mart が差し替わったか、ページがずれた。混ぜて書かずに捨てると、次の cron が新しいバージョンでやり直す
		if (rows.length !== expected || rows.some((r) => r.mart_version !== version)) {
			console.warn(`chunk ${chunk} of ${version} is stale (got ${rows.length} rows, expected ${expected})`);
			message.ack();
			return;
		}

		await env.DB.batch([
			...rows.map((r) => {
				const d = toD1(r);
				return env.DB.prepare(UPSERT_SQL).bind(...COLUMNS.map((c) => d[c]), version);
			}),
			env.DB.prepare("INSERT OR IGNORE INTO sync_chunks (version, chunk, done_at) VALUES (?1, ?2, ?3)").bind(version, chunk, new Date().toISOString()),
		]);
		await finalizeIfComplete(env, version);
		message.ack();
	} catch (e) {
		console.error(`chunk ${chunk} of ${version} failed: ${e instanceof Error ? e.message : String(e)}`);
		message.retry({ delaySeconds: RETRY_DELAY_SECONDS });
	}
}

export async function handleDlq(env: DistributorEnv, message: Message<DistributeMessage>): Promise<void> {
	const { version, chunk } = message.body;
	try {
		await pushGatus(
			env.GATUS_URL,
			GATUS_KEY,
			env.GATUS_TOKEN,
			{ clientId: env.CF_ACCESS_CLIENT_ID, clientSecret: env.CF_ACCESS_CLIENT_SECRET },
			{ success: false, error: `chunk ${chunk} of ${version}: retries exhausted (moved to DLQ)`, durationMs: 0 },
		);
		message.ack();
	} catch (e) {
		console.error(`gatus failure push failed: ${e instanceof Error ? e.message : String(e)}`);
		message.retry({ delaySeconds: RETRY_DELAY_SECONDS });
	}
}

export async function handleQueueBatch(batch: MessageBatch<DistributeMessage>, env: DistributorEnv): Promise<void> {
	for (const message of batch.messages) {
		if (batch.queue === DLQ_NAME) await handleDlq(env, message);
		else await handleChunk(env, message);
	}
}
