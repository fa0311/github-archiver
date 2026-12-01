import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Schedule from "../../../src/commands/schedule.ts";
import { GitHubArchiverPermanentError } from "../../../src/utils/error.ts";
import { createIntegration } from "../../utils/integration.ts";

const fetchLfs = vi.hoisted(() => vi.fn<() => Promise<string[]>>());

vi.mock("../../../src/utils/sleep.ts", () => ({
	sleep: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("../../../src/utils/api/index.ts", () => ({
	createApi: () => ({ describe: async () => "Fixture", gitConfig: () => [] }),
}));

vi.mock("../../../src/utils/git.ts", () => ({
	createGitSpawn: () => ({
		repository: () => ({
			has: async () => true,
			fetch: async () => {},
			writeWebLastModified: async () => {},
			writeDescription: async () => {},
			fetchLfs,
		}),
	}),
}));

describe("schedule", () => {
	const integration = createIntegration();
	const root = fileURLToPath(new URL("../../..", import.meta.url));

	beforeEach(() => {
		vi.stubEnv("LOG_LEVEL", "silent");
		vi.stubEnv("HEARTBEAT_PATH", undefined);
		fetchLfs.mockReset();
	});

	afterEach(async () => {
		vi.unstubAllEnvs();
		await integration.afterEachCall();
	});

	const runOnce = async () => {
		const temp = await integration.temp();
		const configPath = path.join(temp, "schedule.json");
		const statusPath = path.join(temp, "completion_status");
		const queries = [{ type: "url", provider: "github", url: "https://github.com/owner/repo" }];
		await fs.promises.writeFile(configPath, JSON.stringify({ cron: "0 0 * * *", output: path.join(temp, "{name}"), queries }));
		vi.stubEnv("COMPLETION_STATUS_PATH", statusPath);

		await Schedule.run([configPath, "--runOnce"], root);

		return vi.waitFor(() => fs.promises.readFile(statusPath, "utf8"));
	};

	it("keeps the completion status true when LFS objects are missing upstream", async () => {
		fetchLfs.mockResolvedValue(["3b5d6955e2cb6358076fa3c67cc5182f13ee45707e0fade1829ff7d012ed2d0e"]);

		await expect(runOnce()).resolves.toBe("true\n");
		expect(fetchLfs).toHaveBeenCalledTimes(1);
	});

	it("sets the completion status false on a permanent LFS failure without retrying", async () => {
		fetchLfs.mockRejectedValue(new GitHubArchiverPermanentError("authorization error"));

		await expect(runOnce()).resolves.toBe("false\n");
		expect(fetchLfs).toHaveBeenCalledTimes(1);
	});

	it("sets the completion status false when LFS retries are exhausted", async () => {
		fetchLfs.mockRejectedValue(new Error("rate limit exceeded"));

		await expect(runOnce()).resolves.toBe("false\n");
		expect(fetchLfs).toHaveBeenCalledTimes(3);
	});
});
