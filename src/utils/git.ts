import fs from "node:fs";
import path from "node:path";
import { GitHubArchiverCommandError, GitHubArchiverPermanentError } from "./error.ts";
import { statIfExists } from "./fs.ts";
import { type GitConfig, gitConfigEnv } from "./gitconfig.ts";
import { classifyLfsFetchFailure } from "./lfs.ts";
import { type RunOptions, run } from "./spawn.ts";

export const createGitSpawn = (git: string, options: RunOptions) => {
	return {
		repository: (repositoryPath: string, config: GitConfig) => {
			const repositoryOptions = { ...options, env: gitConfigEnv(options.env ?? process.env, config) };

			const removeStaleHeadLock = async () => {
				const lockPath = path.join(repositoryPath, "HEAD.lock");
				const stat = await statIfExists(lockPath);
				if (stat) {
					await fs.promises.rm(lockPath, { force: true });
				}
			};

			return {
				has: async () => {
					return (await statIfExists(repositoryPath)) !== undefined;
				},
				remove: async () => {
					await fs.promises.rm(repositoryPath, { recursive: true, force: true });
				},
				clone: async (url: string) => {
					await run([git, "clone", "--mirror", url, repositoryPath], repositoryOptions);
				},
				fetch: async () => {
					await removeStaleHeadLock();
					await run(
						[
							git,
							"-c",
							"gc.auto=0",
							"-C",
							repositoryPath,
							"fetch",
							"origin",
							"--atomic",
							"--prune",
							"--show-forced-updates",
							"+refs/*:refs/*",
						],
						repositoryOptions,
					);
					const output = await run([git, "-C", repositoryPath, "ls-remote", "--symref", "origin", "HEAD"], repositoryOptions);
					const head = output.symbolicRef("HEAD");
					if (head) {
						await removeStaleHeadLock();
						await run([git, "-C", repositoryPath, "symbolic-ref", "HEAD", head], repositoryOptions);
					}
				},
				fetchLfs: async () => {
					try {
						await run([git, "-C", repositoryPath, "lfs", "fetch", "--all", "origin"], repositoryOptions);
						return [];
					} catch (error) {
						if (!(error instanceof GitHubArchiverCommandError)) {
							throw error;
						}
						const failure = classifyLfsFetchFailure(error.stderr);
						switch (failure.type) {
							case "missing":
								return failure.objects;
							case "transient":
								throw error;
							case "other":
								throw new GitHubArchiverPermanentError(error.message, { cause: error });
						}
					}
				},
				writeDescription: async (description: string) => {
					await fs.promises.writeFile(path.join(repositoryPath, "description"), description);
				},
				writeWebLastModified: async () => {
					const { stdout } = await run([git, "-C", repositoryPath, "log", "--all", "-1", "--format=%ct"], repositoryOptions);
					const lastModified = new Date(Number(stdout) * 1000).toUTCString();
					const webInfoPath = path.join(repositoryPath, "info", "web");
					await fs.promises.mkdir(webInfoPath, { recursive: true });
					await fs.promises.writeFile(path.join(webInfoPath, "last-modified"), `${lastModified}\n`);
				},
			};
		},
	};
};
