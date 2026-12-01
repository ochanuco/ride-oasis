import { handleQueueBatch } from "./consumer.ts";
import { runDistributeCron } from "./cron.ts";
import type { DistributeMessage, DistributorEnv } from "./env.ts";

export default {
	async scheduled(controller, env, _ctx): Promise<void> {
		await runDistributeCron(env, new Date(controller.scheduledTime));
	},
	async queue(batch, env): Promise<void> {
		await handleQueueBatch(batch, env);
	},
} satisfies ExportedHandler<DistributorEnv, DistributeMessage>;
