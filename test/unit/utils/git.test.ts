import { beforeEach, describe, expect, it, vi } from "vitest";
import { createGitHubApi } from "../../../src/utils/api/github.ts";
import { GitHubArchiverCommandError, GitHubArchiverError, GitHubArchiverPermanentError } from "../../../src/utils/error.ts";
import { createGitSpawn } from "../../../src/utils/git.ts";
import { run } from "../../../src/utils/spawn.ts";

vi.mock("../../../src/utils/spawn.ts", () => ({ run: vi.fn() }));

const token = "ghp_secret";
const basic = Buffer.from(`x-access-token:${token}`).toString("base64");
const oid = "3b5d6955e2cb6358076fa3c67cc5182f13ee45707e0fade1829ff7d012ed2d0e";
const lfsFailure = (stderr: string) => new GitHubArchiverCommandError(["git", "lfs", "fetch", "--all", "origin"], 2, stderr);

const createRepository = () => {
	return createGitSpawn("git", { env: { PATH: "/bin" } }).repository("/nonexistent/archive.git", createGitHubApi(token).gitConfig);
};

describe("createGitSpawn", () => {
	beforeEach(() => {
		vi.mocked(run).mockReset();
		vi.mocked(run).mockResolvedValue({ stdout: "", stderr: "", symbolicRef: () => "refs/heads/main" });
	});

	it("passes the token through the environment and never through argv", async () => {
		const repository = createRepository();

		await repository.clone("https://github.com/owner/repo.git");
		await repository.fetch();
		await repository.fetchLfs();

		const calls = vi.mocked(run).mock.calls;
		expect(calls.map(([commands]) => commands.slice(0, 4).join(" "))).toEqual([
			"git clone --mirror https://github.com/owner/repo.git",
			"git -c gc.auto=0 -C",
			"git -C /nonexistent/archive.git ls-remote",
			"git -C /nonexistent/archive.git symbolic-ref",
			"git -C /nonexistent/archive.git lfs",
		]);
		for (const [commands, options] of calls) {
			expect(commands.join(" ")).not.toContain(basic);
			expect(commands.join(" ")).not.toContain(token);
			expect(options.env).toEqual({
				PATH: "/bin",
				GIT_CONFIG_COUNT: "1",
				GIT_CONFIG_KEY_0: "http.extraHeader",
				GIT_CONFIG_VALUE_0: `Authorization: Basic ${basic}`,
			});
		}
	});

	it("keeps the token out of command failure messages", async () => {
		vi.mocked(run).mockImplementation(async (commands) => {
			throw new GitHubArchiverCommandError(commands, 128, "fatal: repository not found\n");
		});
		const repository = createRepository();

		for (const command of [() => repository.clone("https://github.com/owner/repo.git"), repository.fetch, repository.fetchLfs]) {
			const error = await command().catch((error: Error) => error);
			expect(error).toBeInstanceOf(GitHubArchiverError);
			expect((error as Error).message).not.toContain(basic);
			expect((error as Error).message).not.toContain(token);
		}
	});

	describe("fetchLfs", () => {
		it("returns nothing missing when the fetch succeeds", async () => {
			await expect(createRepository().fetchLfs()).resolves.toEqual([]);
		});

		it("returns the OIDs of objects deleted upstream instead of failing", async () => {
			vi.mocked(run).mockRejectedValue(
				lfsFailure(
					`[${oid}] Object does not exist on the server: [404] Object does not exist on the server\nerror: failed to fetch some objects from 'https://github.com/owner/repo.git/info/lfs'\n`,
				),
			);

			await expect(createRepository().fetchLfs()).resolves.toEqual([oid]);
		});

		it("rethrows a transient failure unchanged so that it is retried", async () => {
			const failure = lfsFailure("batch response: Rate limit exceeded: https://github.com/owner/repo.git/info/lfs/objects/batch\n");
			vi.mocked(run).mockRejectedValue(failure);

			await expect(createRepository().fetchLfs()).rejects.toBe(failure);
		});

		it("marks any other failure as permanent", async () => {
			const failure = lfsFailure("batch response: Authorization error: https://github.com/owner/repo.git/info/lfs/objects/batch\n");
			vi.mocked(run).mockRejectedValue(failure);

			const error = await createRepository()
				.fetchLfs()
				.catch((error: Error) => error);
			expect(error).toBeInstanceOf(GitHubArchiverPermanentError);
			expect(error).toMatchObject({ message: failure.message, cause: failure });
		});

		it("does not classify a failure to start git", async () => {
			const failure = Object.assign(new Error("spawn git ENOENT"), { code: "ENOENT" });
			vi.mocked(run).mockRejectedValue(failure);

			await expect(createRepository().fetchLfs()).rejects.toBe(failure);
		});
	});
});
