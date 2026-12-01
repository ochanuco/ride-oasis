import { createAreamarkerChain } from "./areamarker.ts";
import type { AreamarkerConfig } from "./areamarker.ts";
import { familymart } from "./familymart.ts";
import { michiNoEki } from "./michinoeki.ts";
import { ministop } from "./ministop.ts";
import type { ChainModule } from "./types.ts";
import { createZenshoChain } from "./zensho.ts";
import type { ZenshoConfig } from "./zensho.ts";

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

export const SUKIYA_CONFIG: ZenshoConfig = { chain: "sukiya", queueBinding: "QUEUE_SUKIYA", origin: "https://maps.sukiya.jp" };

export const NAKAU_CONFIG: ZenshoConfig = { chain: "nakau", queueBinding: "QUEUE_NAKAU", origin: "https://maps.nakau.co.jp" };

export const ENABLED_CHAINS: ChainModule[] = [
	...[DAILY_YAMAZAKI_CONFIG, LAWSON_CONFIG, SEVEN_ELEVEN_CONFIG].map(createAreamarkerChain),
	familymart,
	ministop,
	...[SUKIYA_CONFIG, NAKAU_CONFIG].map(createZenshoChain),
	michiNoEki,
];

export function chainByName(name: string): ChainModule | undefined {
	return ENABLED_CHAINS.find((c) => c.chain === name);
}

export const queueName = (chain: string): string => `ride-oasis-collect-${chain}`;
export const DLQ_NAME = "ride-oasis-collect-dlq";
