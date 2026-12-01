import { describe, expect, it } from "vitest";
import { classifyLfsFetchFailure } from "../../../src/utils/lfs.ts";

const oid1 = "3b5d6955e2cb6358076fa3c67cc5182f13ee45707e0fade1829ff7d012ed2d0e";
const oid2 = "fbc6017d00588754e22e0c7eb2f786a008a74d309c03c8085fa2fad418a83dac";
const missing = (oid: string) => `[${oid}] Object does not exist on the server: [404] Object does not exist on the server`;
const summary = "error: failed to fetch some objects from 'https://github.com/owner/repo.git/info/lfs'";
const stderr = (...lines: string[]) => ["Fetching all references...", ...lines, summary, ""].join("\n");

describe("classifyLfsFetchFailure", () => {
	it("reports the OIDs when every failure is an object deleted upstream", () => {
		expect(classifyLfsFetchFailure(stderr(missing(oid1), missing(oid2)))).toEqual({ type: "missing", oids: [oid1, oid2] });
	});

	it("accepts CRLF output", () => {
		expect(classifyLfsFetchFailure(stderr(missing(oid1)).replaceAll("\n", "\r\n"))).toEqual({ type: "missing", oids: [oid1] });
	});

	it.each([
		[
			"a DNS failure",
			'batch response: Post "https://github.com/owner/repo.git/info/lfs/objects/batch": dial tcp: lookup github.com: no such host',
		],
		["a timeout", 'batch response: Post "https://github.com/owner/repo.git/info/lfs/objects/batch": net/http: TLS handshake timeout'],
		["a reset connection", `LFS: Get "https://example.com/${oid1}": read tcp 10.0.0.2:443: read: connection reset by peer`],
		["a truncated response", `LFS: Get "https://example.com/${oid1}": unexpected EOF`],
		["a rate limit", "batch response: Rate limit exceeded: https://github.com/owner/repo.git/info/lfs/objects/batch"],
		["a server error", "batch response: Fatal error: Server error: https://github.com/owner/repo.git/info/lfs/objects/batch"],
		["an unnamed 5xx status", "batch response: Server error https://github.com/owner/repo.git/info/lfs/objects/batch from HTTP 502"],
		["a per-object 5xx", `[${oid1}] Internal error: [500] Internal error`],
	])("treats %s as transient", (_, line) => {
		expect(classifyLfsFetchFailure(stderr(line))).toEqual({ type: "transient" });
	});

	it("stays transient when missing objects are mixed with a transient failure", () => {
		expect(classifyLfsFetchFailure(stderr(missing(oid1), `[${oid2}] Internal error: [503] Internal error`))).toEqual({ type: "transient" });
	});

	it.each([
		[
			"an authorization failure",
			"batch response: Authorization error: https://github.com/owner/repo.git/info/lfs/objects/batch\nCheck that you have proper access to the repository",
		],
		[
			"a repository-level 404",
			"batch response: Repository or object not found: https://github.com/owner/repo.git/info/lfs/objects/batch\nCheck that it exists and that you have proper access to it",
		],
		["a per-object 404 with another message", `[${oid1}] Not found: [404] Not found`],
		["a per-object error with another status", `[${oid1}] Object does not exist on the server: [410] Object does not exist on the server`],
	])("treats %s as other", (_, line) => {
		expect(classifyLfsFetchFailure(stderr(line))).toEqual({ type: "other" });
	});

	it("is other when missing objects are mixed with an unrelated failure", () => {
		expect(classifyLfsFetchFailure(stderr(missing(oid1), "batch response: Authorization error: https://example.com"))).toEqual({
			type: "other",
		});
	});

	it("is other when nothing explains the failure", () => {
		expect(classifyLfsFetchFailure("")).toEqual({ type: "other" });
		expect(classifyLfsFetchFailure(stderr())).toEqual({ type: "other" });
	});
});
