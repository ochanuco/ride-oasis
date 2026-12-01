import { createAreamarkerChain } from "./areamarker.ts";
import type { AreamarkerConfig } from "./areamarker.ts";
import type { ChainModule } from "./types.ts";

export const DAILY_YAMAZAKI_CONFIG: AreamarkerConfig = {
	chain: "daily-yamazaki",
	queueBinding: "QUEUE_DAILY_YAMAZAKI",
	host: "ss-api.areamarker.com",
	corpId: "daily-yamazaki",
	referer: "https://www.areamarker.com/daily-yamazaki/top",
};

// M2 で有効にする。queueBinding は wrangler.jsonc に Queue を足すときに型へ加える
export const LAWSON_CONFIG = {
	chain: "lawson",
	host: "ss-api.areamarker.com",
	corpId: "lawson",
	referer: "https://www.areamarker.com/lawson/map",
} as const;

export const SEVEN_ELEVEN_CONFIG = {
	chain: "seven-eleven",
	host: "seven-eleven-ss-api.areamarker.com",
	corpId: "711map",
	referer: "https://seven-eleven.areamarker.com/711map/map/01",
} as const;

export const ENABLED_CHAINS: ChainModule[] = [createAreamarkerChain(DAILY_YAMAZAKI_CONFIG)];

export function chainByName(name: string): ChainModule | undefined {
	return ENABLED_CHAINS.find((c) => c.chain === name);
}

export const queueName = (chain: string): string => `ride-oasis-collect-${chain}`;
export const DLQ_NAME = "ride-oasis-collect-dlq";
