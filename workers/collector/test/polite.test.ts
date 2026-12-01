import { afterEach, describe, expect, it, vi } from "vitest";
import { createPoliteFetch, USER_AGENT } from "../src/polite.ts";

afterEach(() => {
	vi.unstubAllGlobals();
});

describe("polite fetch の User-Agent", () => {
	it("指定がなければ調査と同じブラウザの User-Agent を付ける", async () => {
		const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => new Response("ok"));
		vi.stubGlobal("fetch", fetchMock);
		await createPoliteFetch(0)("https://example.invalid/", { headers: { referer: "https://example.invalid/top" } });
		const headers = new Headers(fetchMock.mock.calls[0]?.[1]?.headers);
		expect(headers.get("user-agent")).toBe(USER_AGENT);
		expect(headers.get("referer")).toBe("https://example.invalid/top");
	});

	it("呼び出し側が User-Agent を指定したらそれを使う", async () => {
		const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => new Response("ok"));
		vi.stubGlobal("fetch", fetchMock);
		await createPoliteFetch(0)("https://example.invalid/", { headers: { "user-agent": "custom" } });
		const headers = new Headers(fetchMock.mock.calls[0]?.[1]?.headers);
		expect(headers.get("user-agent")).toBe("custom");
	});
});
