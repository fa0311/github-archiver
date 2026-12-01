import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import { createGitHubApi } from "../../../src/utils/api/github.js";
import { GitHubArchiverCommandError } from "../../../src/utils/error.js";
import { createGitSpawn } from "../../../src/utils/git.js";
import { createIntegration } from "../../utils/integration.js";

const env = {
	GIT_CONFIG_GLOBAL: fileURLToPath(new URL("../../fixtures/gitconfig", import.meta.url)),
	GIT_CONFIG_NOSYSTEM: "1",
};

const listen = async (server: http.Server) => {
	server.listen(0, "127.0.0.1");
	await once(server, "listening");
	return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
};

const createGit = async (cwd: string, archivePath: string) => {
	const run = async (...args: string[]) => {
		const { stdout } = await promisify(execFile)("git", args, { cwd, env });
		return stdout.trim();
	};

	const commit = async (file: string, content: string, commitOptions?: { date?: string }) => {
		await fs.promises.writeFile(path.join(cwd, file), content);
		await run("add", file);

		const commitEnv = commitOptions?.date ? { ...env, GIT_AUTHOR_DATE: commitOptions.date, GIT_COMMITTER_DATE: commitOptions.date } : env;
		await promisify(execFile)("git", ["commit", "--allow-empty-message", "-m", ""], { cwd, env: commitEnv });
		return run("rev-parse", "HEAD");
	};

	const ref = (ref: string) => {
		return run("--git-dir", archivePath, "rev-parse", ref);
	};

	const symbolicRef = (ref: string) => {
		return run("--git-dir", archivePath, "symbolic-ref", ref);
	};

	const hasRef = async (ref: string) => {
		try {
			await run("--git-dir", archivePath, "show-ref", "--verify", "--quiet", ref);
			return true;
		} catch {
			return false;
		}
	};

	await run("init", "--initial-branch=main");

	return { cwd, env, run, commit, ref, symbolicRef, hasRef };
};

describe("createGitSpawn", () => {
	const integration = createIntegration();

	afterEach(integration.afterEachCall);

	const createArchive = async (description = "Fixture description") => {
		const temp = await integration.temp();
		const sourcePath = path.join(temp, "source");
		const archivePath = path.join(temp, "archive.git");
		await fs.promises.mkdir(sourcePath, { recursive: true });

		const git = await createGit(sourcePath, archivePath);
		const archive = await createGitSpawn("git", { env: git.env });
		const base = await git.commit("README.md", "# fixture\n", { date: "Thu, 02 Jan 2020 03:04:05 +0000" });
		const repository = archive.repository(archivePath, []);
		const headLockPath = path.join(archivePath, "HEAD.lock");
		const descriptionPath = path.join(archivePath, "description");
		const webLastModifiedPath = path.join(archivePath, "info", "web", "last-modified");
		const readDescription = () => fs.promises.readFile(descriptionPath, "utf8");
		const readWebLastModified = () => fs.promises.readFile(webLastModifiedPath, "utf8");

		const clone = async () => {
			expect(await repository.has()).toBe(false);
			await repository.clone(sourcePath);
			await repository.writeWebLastModified();
			await repository.writeDescription(description);
			expect(await repository.has()).toBe(true);
		};

		return { archive, archivePath, repository, headLockPath, readDescription, readWebLastModified, base, git, clone };
	};

	it("clones a mirror with local branches and tags", async () => {
		const { base, git, clone } = await createArchive();

		await git.run("checkout", "-b", "feature", base);
		const feature = await git.commit("feature.txt", "feature\n");
		await git.run("tag", "v1", base);

		await clone();

		await expect(git.ref("refs/heads/main")).resolves.toBe(base);
		await expect(git.ref("refs/heads/feature")).resolves.toBe(feature);
		await expect(git.ref("refs/tags/v1")).resolves.toBe(base);
	});

	it("writes web last-modified after cloning", async () => {
		const { clone, readWebLastModified } = await createArchive();

		await clone();

		await expect(readWebLastModified()).resolves.toBe("Thu, 02 Jan 2020 03:04:05 GMT\n");
	});

	it("writes repository description after cloning", async () => {
		const { clone, readDescription } = await createArchive("Fixture description");

		await clone();

		await expect(readDescription()).resolves.toBe("Fixture description");
	});

	it("writes an empty repository description after cloning", async () => {
		const { clone, readDescription } = await createArchive("");

		await clone();

		await expect(readDescription()).resolves.toBe("");
	});

	it("updates web last-modified after fetching", async () => {
		const { repository, git, clone, readWebLastModified } = await createArchive();

		await clone();
		await git.commit("updated.txt", "updated\n", { date: "Fri, 03 Jan 2020 04:05:06 +0000" });
		await repository.fetch();
		await repository.writeWebLastModified();

		await expect(readWebLastModified()).resolves.toBe("Fri, 03 Jan 2020 04:05:06 GMT\n");
	});

	it("updates repository description after fetching", async () => {
		const { repository, git, clone, readDescription } = await createArchive("Old description");

		await clone();
		await git.commit("updated.txt", "updated\n");
		await repository.fetch();
		await repository.writeDescription("Updated description");

		await expect(readDescription()).resolves.toBe("Updated description");
	});

	it("fetches branches and tags created after the mirror clone", async () => {
		const { repository, base, git, clone } = await createArchive();

		await clone();

		await git.run("checkout", "-b", "new-branch", base);
		const newTip = await git.commit("new-branch.txt", "new branch\n");
		await git.run("tag", "new-tag", newTip);
		await git.run("checkout", "main");
		await repository.fetch();

		await expect(git.ref("refs/heads/new-branch")).resolves.toBe(newTip);
		await expect(git.ref("refs/tags/new-tag")).resolves.toBe(newTip);
	});

	it("mirrors a default branch change", async () => {
		const { repository, base, git, clone } = await createArchive();

		await clone();
		await expect(git.symbolicRef("HEAD")).resolves.toBe("refs/heads/main");

		await git.run("checkout", "-b", "new-default", base);
		const newDefaultTip = await git.commit("default.txt", "new default\n");
		await repository.fetch();

		await expect(git.symbolicRef("HEAD")).resolves.toBe("refs/heads/new-default");
		await expect(git.ref("HEAD")).resolves.toBe(newDefaultTip);
	});

	it("removes a leftover HEAD lock before fetching", async () => {
		const { repository, headLockPath, clone } = await createArchive();

		await clone();
		await fs.promises.writeFile(headLockPath, "");

		await expect(repository.fetch()).resolves.toBeUndefined();
		await expect(fs.promises.access(headLockPath)).rejects.toMatchObject({ code: "ENOENT" });
	});

	it("removes a leftover HEAD lock before updating the default branch", async () => {
		const { repository, headLockPath, base, git, clone } = await createArchive();

		await clone();
		await git.run("checkout", "-b", "new-default", base);
		const newDefaultTip = await git.commit("default.txt", "new default\n");
		await fs.promises.writeFile(headLockPath, "");

		await expect(repository.fetch()).resolves.toBeUndefined();
		await expect(fs.promises.access(headLockPath)).rejects.toMatchObject({ code: "ENOENT" });
		await expect(git.symbolicRef("HEAD")).resolves.toBe("refs/heads/new-default");
		await expect(git.ref("HEAD")).resolves.toBe(newDefaultTip);
	});

	it("prunes deleted branches", async () => {
		const { repository, base, git, clone } = await createArchive();

		await git.run("checkout", "-b", "deleted-branch", base);
		await git.commit("deleted.txt", "delete me\n");
		await git.run("checkout", "main");
		await clone();
		await expect(git.hasRef("refs/heads/deleted-branch")).resolves.toBe(true);

		await git.run("branch", "-D", "deleted-branch");
		await repository.fetch();

		await expect(git.hasRef("refs/heads/deleted-branch")).resolves.toBe(false);
	});

	it("prunes deleted tags", async () => {
		const { repository, base, git, clone } = await createArchive();

		await git.run("tag", "deleted-tag", base);
		await clone();
		await expect(git.hasRef("refs/tags/deleted-tag")).resolves.toBe(true);

		await git.run("tag", "-d", "deleted-tag");
		await repository.fetch();

		await expect(git.hasRef("refs/tags/deleted-tag")).resolves.toBe(false);
	});

	it("mirrors a force-pushed branch", async () => {
		const { repository, base, git, clone } = await createArchive();

		await git.run("checkout", "-b", "force-updated-branch", base);
		await git.commit("force.txt", "old 1\n");
		const oldTip = await git.commit("force.txt", "old 2\n");
		await clone();
		await expect(git.ref("refs/heads/force-updated-branch")).resolves.toBe(oldTip);

		await git.run("reset", "--hard", base);
		const newTip = await git.commit("force.txt", "new\n");
		await git.run("checkout", "main");
		await repository.fetch();

		await expect(git.ref("refs/heads/force-updated-branch")).resolves.toBe(newTip);
		expect(newTip).not.toBe(oldTip);
	});

	it("mirrors a moved tag", async () => {
		const { repository, base, git, clone } = await createArchive();

		await git.run("tag", "moved-tag", base);
		await clone();
		await expect(git.ref("refs/tags/moved-tag")).resolves.toBe(base);

		const newTip = await git.commit("tag-target.txt", "new tag target\n");
		await git.run("tag", "-f", "moved-tag", newTip);
		await repository.fetch();

		await expect(git.ref("refs/tags/moved-tag")).resolves.toBe(newTip);
	});

	it("mirrors a branch deleted and recreated with the same name", async () => {
		const { repository, base, git, clone } = await createArchive();

		await git.run("checkout", "-b", "recreated-branch", base);
		const oldTip = await git.commit("recreated.txt", "old\n");
		await git.run("checkout", "main");
		await clone();
		await expect(git.ref("refs/heads/recreated-branch")).resolves.toBe(oldTip);

		await git.run("branch", "-D", "recreated-branch");
		await git.run("checkout", "-b", "recreated-branch", base);
		const newTip = await git.commit("recreated.txt", "new\n");
		await git.run("checkout", "main");
		await repository.fetch();

		await expect(git.ref("refs/heads/recreated-branch")).resolves.toBe(newTip);
		expect(newTip).not.toBe(oldTip);
	});

	it("fetches LFS objects of a repository without any", async () => {
		const { repository, clone } = await createArchive();

		await clone();

		await expect(repository.fetchLfs()).resolves.toEqual([]);
	});

	it("reports LFS objects deleted upstream without failing", async () => {
		const { archive, archivePath, git, clone } = await createArchive();
		const oid = "3b5d6955e2cb6358076fa3c67cc5182f13ee45707e0fade1829ff7d012ed2d0e";
		await git.commit("asset.bin", `version https://git-lfs.github.com/spec/v1\noid sha256:${oid}\nsize 12\n`);
		await clone();

		await using server = http.createServer((_, response) => {
			const error = { code: 404, message: "Object does not exist on the server" };
			response.writeHead(200, { "Content-Type": "application/vnd.git-lfs+json" });
			response.end(JSON.stringify({ transfer: "basic", objects: [{ oid, size: 12, error }] }));
		});
		const repository = archive.repository(archivePath, [["lfs.url", `${await listen(server)}/lfs`]]);

		await expect(repository.fetchLfs()).resolves.toEqual([oid]);
	});

	it("reports LFS objects whose download answers 404 without failing", async () => {
		const { archive, archivePath, git, clone } = await createArchive();
		const oid = "3b5d6955e2cb6358076fa3c67cc5182f13ee45707e0fade1829ff7d012ed2d0e";
		await git.commit("asset.bin", `version https://git-lfs.github.com/spec/v1\noid sha256:${oid}\nsize 12\n`);
		await clone();

		await using storage = http.createServer((_, response) => {
			response.writeHead(404).end();
		});
		const href = `${await listen(storage)}/objects/${oid}?signature=secret`;
		await using server = http.createServer((_, response) => {
			response.writeHead(200, { "Content-Type": "application/vnd.git-lfs+json" });
			response.end(JSON.stringify({ transfer: "basic", objects: [{ oid, size: 12, actions: { download: { href } } }] }));
		});
		const repository = archive.repository(archivePath, [
			["lfs.url", `${await listen(server)}/lfs`],
			["lfs.transfer.maxretries", "1"],
		]);

		await expect(repository.fetchLfs()).resolves.toEqual([oid]);
	});

	it("sends the token to the repository host only, not to LFS storage on another host", async () => {
		const { archive, archivePath, git, clone } = await createArchive();
		const content = "lfs content\n";
		const oid = createHash("sha256").update(content).digest("hex");
		await git.commit("asset.bin", `version https://git-lfs.github.com/spec/v1\noid sha256:${oid}\nsize ${content.length}\n`);
		await clone();

		const token = "ghp_secret";
		const basic = Buffer.from(`x-access-token:${token}`).toString("base64");
		const storageAuthorizations: (string | undefined)[] = [];
		const serverAuthorizations: (string | undefined)[] = [];
		await using storage = http.createServer((request, response) => {
			storageAuthorizations.push(request.headers.authorization);
			response.writeHead(200, { "Content-Type": "application/octet-stream" }).end(content);
		});
		const href = `${await listen(storage)}/objects/${oid}`;
		await using server = http.createServer((request, response) => {
			serverAuthorizations.push(request.headers.authorization);
			response.writeHead(200, { "Content-Type": "application/vnd.git-lfs+json" });
			response.end(JSON.stringify({ transfer: "basic", objects: [{ oid, size: content.length, actions: { download: { href } } }] }));
		});
		const url = await listen(server);
		const repository = archive.repository(archivePath, [
			...createGitHubApi(token).gitConfig(new URL(`${url}/owner/repo.git`)),
			["lfs.url", `${url}/owner/repo.git/info/lfs`],
		]);

		await expect(repository.fetchLfs()).resolves.toEqual([]);
		await expect(
			fs.promises.readFile(path.join(archivePath, "lfs", "objects", oid.slice(0, 2), oid.slice(2, 4), oid), "utf8"),
		).resolves.toBe(content);
		expect(serverAuthorizations).toEqual([`Basic ${basic}`]);
		expect(storageAuthorizations).toEqual([undefined]);
	});

	it("sends the token from the environment and keeps it out of failures", async () => {
		const temp = await integration.temp();
		const token = "ghp_secret";
		const basic = Buffer.from(`x-access-token:${token}`).toString("base64");
		const authorizations: (string | undefined)[] = [];

		await using server = http.createServer((request, response) => {
			authorizations.push(request.headers.authorization);
			response.writeHead(404).end();
		});
		const url = `${await listen(server)}/owner/repo.git`;
		const repository = createGitSpawn("git", { env }).repository(
			path.join(temp, "archive.git"),
			createGitHubApi(token).gitConfig(new URL(url)),
		);

		const error = await repository.clone(url).catch((error: Error) => error);
		expect(error).toBeInstanceOf(GitHubArchiverCommandError);
		expect((error as Error).message).not.toContain(basic);
		expect((error as Error).message).not.toContain(token);
		expect(authorizations).toContain(`Basic ${basic}`);
	});
});
