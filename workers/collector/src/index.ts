import type { ShardMessage } from "./chains/types.ts";
import { closeRuns } from "./closer.ts";
import { handleQueueBatch } from "./consumer.ts";
import type { CollectorEnv } from "./env.ts";
import { planRun } from "./planner.ts";
import { openSink } from "./sink.ts";

export const PLANNER_CRON = "0 16 * * SUN";

export default {
	async scheduled(controller, env, _ctx): Promise<void> {
		const sink = await openSink(env);
		const now = new Date(controller.scheduledTime);
		if (controller.cron === PLANNER_CRON) {
			console.log(`planned run ${await planRun(env, sink, now)}`);
		} else {
			await closeRuns(env, sink, now);
		}
	},
	async queue(batch, env): Promise<void> {
		await handleQueueBatch(batch, env, openSink);
	},
} satisfies ExportedHandler<CollectorEnv, ShardMessage>;
