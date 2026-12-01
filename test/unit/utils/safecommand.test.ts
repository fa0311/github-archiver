import { beforeEach, describe, expect, it, vi } from "vitest";
import { GitHubArchiverPermanentError } from "../../../src/utils/error.ts";
import { createSafeCommand } from "../../../src/utils/safecommand.ts";

vi.mock("../../../src/utils/sleep.ts", () => ({
	sleep: vi.fn().mockResolvedValue(undefined),
}));

describe("createSafeCommand", () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	it("retries a failing command until it succeeds", async () => {
		const callback = vi.fn().mockRejectedValueOnce(new Error("fail")).mockResolvedValueOnce("result");

		await expect(createSafeCommand()(callback)).resolves.toBe("result");

		expect(callback).toHaveBeenCalledTimes(2);
	});

	it("gives up after the maximum number of attempts", async () => {
		const callback = vi.fn().mockRejectedValue(new Error("fail"));

		await expect(createSafeCommand()(callback)).rejects.toThrow("Maximum retry attempts exceeded");

		expect(callback).toHaveBeenCalledTimes(3);
	});

	it("does not retry a permanent error", async () => {
		const error = new GitHubArchiverPermanentError("permanent");
		const callback = vi.fn().mockRejectedValue(error);

		await expect(createSafeCommand()(callback)).rejects.toBe(error);

		expect(callback).toHaveBeenCalledTimes(1);
	});
});
