import { describe, expect, it } from "vitest";
import { classifyLfsFetchFailure } from "../../../src/utils/lfs.ts";

const oid1 = "3b5d6955e2cb6358076fa3c67cc5182f13ee45707e0fade1829ff7d012ed2d0e";
const oid2 = "fbc6017d00588754e22e0c7eb2f786a008a74d309c03c8085fa2fad418a83dac";
const batch = "https://github.com/owner/repo.git/info/lfs/objects/batch";
const missing = (oid: string, message = "Object does not exist on the server") => `[${oid}] ${message}: [404] ${message}`;
const summary = "error: failed to fetch some objects from 'https://github.com/owner/repo.git/info/lfs'";
const stderr = (...lines: string[]) => ["Fetching all references...", ...lines, summary, ""].join("\n");

describe("classifyLfsFetchFailure", () => {
	it("reports the OIDs when every failure is an object deleted upstream", () => {
		expect(classifyLfsFetchFailure(stderr(missing(oid1), missing(oid2)))).toEqual({ type: "missing", objects: [oid1, oid2] });
	});

	it.each([
		["GitLab", "Object does not exist on the server or you don't have permissions to access it"],
		["Gitea", "Not Found"],
	])("recognizes a per-object 404 by its status whatever %s calls it", (_, message) => {
		expect(classifyLfsFetchFailure(stderr(missing(oid1, message)))).toEqual({ type: "missing", objects: [oid1] });
	});

	it("reports an object whose download answers 404 after a successful batch call", () => {
		const lines = [
			`LFS: Repository or object not found: https://storage.example.com/lfs/${oid1}?X-Amz-Signature=secret`,
			"Check that it exists and that you have proper access to it",
		];

		expect(classifyLfsFetchFailure(stderr(...lines, missing(oid2)))).toEqual({ type: "missing", objects: [oid1, oid2] });
	});

	it("reports the download URL without its query when it does not contain the OID", () => {
		const line = "LFS: Repository or object not found: https://storage.example.com/3b/5d/6955e2cb?X-Amz-Signature=secret";

		expect(classifyLfsFetchFailure(stderr(line))).toEqual({ type: "missing", objects: ["https://storage.example.com/3b/5d/6955e2cb"] });
	});

	it("accepts CRLF output", () => {
		expect(classifyLfsFetchFailure(stderr(missing(oid1)).replaceAll("\n", "\r\n"))).toEqual({ type: "missing", objects: [oid1] });
	});

	it.each([
		["a DNS failure", `batch response: Post "${batch}": dial tcp: lookup github.com: no such host`],
		["a timeout", `batch response: Post "${batch}": net/http: TLS handshake timeout`],
		["a reset connection", `LFS: Get "https://example.com/${oid1}": read tcp 10.0.0.2:443: read: connection reset by peer`],
		["a truncated response", `LFS: Get "https://example.com/${oid1}": unexpected EOF`],
		["a rate limit", `batch response: Rate limit exceeded: ${batch}`],
		[
			"a server error on the batch call",
			`batch response: Fatal error: Server error: ${batch}\n\nErrors logged to '/archive.git/lfs/logs/20261201T173859.856748935.log'.\nUse \`git lfs logs last\` to view the log.`,
		],
		["a server error on a download", `Fatal error: Server error: https://storage.example.com/lfs/${oid1}`],
		["an unnamed 5xx status", `batch response: Server error ${batch} from HTTP 502`],
		["a per-object 5xx", `[${oid1}] Internal error: [500] Internal error`],
	])("treats %s as transient", (_, line) => {
		expect(classifyLfsFetchFailure(stderr(line))).toEqual({ type: "transient" });
	});

	it("stays transient when missing objects are mixed with a transient failure", () => {
		expect(classifyLfsFetchFailure(stderr(missing(oid1), `[${oid2}] Internal error: [503] Internal error`))).toEqual({ type: "transient" });
	});

	it.each([
		[
			"a repository-level 404",
			`batch response: Repository or object not found: ${batch}\nCheck that it exists and that you have proper access to it`,
		],
		["a forbidden batch call", `batch response: Authorization error: ${batch}\nCheck that you have proper access to the repository`],
		[
			"missing credentials on the batch call",
			"fatal: could not read Username for 'https://github.com': terminal prompts disabled\nbatch response: Git credentials for https://github.com/owner/repo.git/info/lfs not found.",
		],
		[
			"a forbidden download",
			`LFS: Authorization error: https://storage.example.com/lfs/${oid1}\nCheck that you have proper access to the repository`,
		],
		["missing credentials on a download", `LFS: Git credentials for https://storage.example.com/lfs/${oid1} not found.`],
		["a download failure that names neither a status nor an object", "LFS: Not Found"],
		["a per-object error with another status", `[${oid1}] Gone: [410] Gone`],
	])("treats %s as other", (_, line) => {
		expect(classifyLfsFetchFailure(stderr(line))).toEqual({ type: "other" });
	});

	it("is other when missing objects are mixed with an unrelated failure", () => {
		expect(classifyLfsFetchFailure(stderr(missing(oid1), `batch response: Authorization error: ${batch}`))).toEqual({ type: "other" });
	});

	it("is other when nothing explains the failure", () => {
		expect(classifyLfsFetchFailure("")).toEqual({ type: "other" });
		expect(classifyLfsFetchFailure(stderr())).toEqual({ type: "other" });
	});
});
