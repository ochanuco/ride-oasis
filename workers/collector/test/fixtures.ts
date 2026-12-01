import { readFileSync } from "node:fs";
import { join } from "node:path";

export const fixture = (name: string): string => readFileSync(join(import.meta.dirname, "fixtures", name), "utf8");

export const fixtureJson = <T = unknown>(name: string): T => JSON.parse(fixture(name)) as T;

export type Call = { url: string; init?: RequestInit };

export function scriptedFetch(responses: (() => Response)[]) {
	const calls: Call[] = [];
	const fetch = async (url: string, init?: RequestInit) => {
		calls.push({ url, init });
		const next = responses.shift();
		if (!next) throw new Error(`unexpected request: ${url}`);
		return next();
	};
	return { calls, fetch };
}
