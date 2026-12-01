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

export const LAWSON_CONFIG: AreamarkerConfig = {
	chain: "lawson",
	queueBinding: "QUEUE_LAWSON",
	host: "ss-api.areamarker.com",
	corpId: "lawson",
	referer: "https://www.areamarker.com/lawson/map",
};

export const SEVEN_ELEVEN_CONFIG: AreamarkerConfig = {
	chain: "seven-eleven",
	queueBinding: "QUEUE_SEVEN_ELEVEN",
	host: "seven-eleven-ss-api.areamarker.com",
	corpId: "711map",
	referer: "https://seven-eleven.areamarker.com/711map/map/01",
};

export const ENABLED_CHAINS: ChainModule[] = [DAILY_YAMAZAKI_CONFIG, LAWSON_CONFIG, SEVEN_ELEVEN_CONFIG].map(createAreamarkerChain);

export function chainByName(name: string): ChainModule | undefined {
	return ENABLED_CHAINS.find((c) => c.chain === name);
}

export const queueName = (chain: string): string => `ride-oasis-collect-${chain}`;
export const DLQ_NAME = "ride-oasis-collect-dlq";
