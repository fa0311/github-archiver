const missingInBatch = /^\[([0-9a-f]{64})\] .*: \[404\]/;
const missingOnDownload = /^LFS: Repository or object not found: ([^\s?]+)/;

const noise = [
	/^Fetching all references\.\.\.$/,
	/^Check that it exists and that you have proper access to it$/,
	/^Errors logged to '.*'\.$/,
	/^Use `git lfs logs last` to view the log\.$/,
	/^error: failed to fetch some objects from /,
];

const transient = [
	/rate limit/i,
	/bandwidth limit exceeded/i,
	/server error/i,
	/\[(429|5\d\d)\]/,
	/from HTTP (429|5\d\d)/,
	/dial tcp|no such host|temporary failure in name resolution|network is unreachable/i,
	/connection (reset|refused)|broken pipe|unexpected EOF|: EOF$/i,
	/i\/o timeout|handshake timeout|deadline exceeded/i,
];

const missingObject = (line: string) => {
	const batch = missingInBatch.exec(line);
	if (batch) {
		return batch[1];
	}
	const download = missingOnDownload.exec(line);
	if (download) {
		return /[0-9a-f]{64}/.exec(download[1])?.[0] ?? download[1];
	}
};

export const classifyLfsFetchFailure = (stderr: string) => {
	const failures = stderr
		.split(/\r\n|\r|\n/)
		.map((line) => line.trim())
		.filter((line) => line !== "" && !noise.some((pattern) => pattern.test(line)))
		.map((line) => ({ line, missing: missingObject(line) }));
	const objects = failures.flatMap(({ missing }) => missing ?? []);

	if (objects.length > 0 && objects.length === failures.length) {
		return { type: "missing", objects } as const;
	}
	if (failures.some(({ line, missing }) => missing === undefined && transient.some((pattern) => pattern.test(line)))) {
		return { type: "transient" } as const;
	}
	return { type: "other" } as const;
};
