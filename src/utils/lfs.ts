const missingObject = /^\[([0-9a-f]{64})\] Object does not exist on the server: \[404\]/;

const noise = [/^Fetching all references\.\.\.$/, /^error: failed to fetch some objects from /];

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

export const classifyLfsFetchFailure = (stderr: string) => {
	const failures = stderr
		.split(/\r\n|\r|\n/)
		.map((line) => line.trim())
		.filter((line) => line !== "" && !noise.some((pattern) => pattern.test(line)));
	const oids = failures.flatMap((line) => missingObject.exec(line)?.[1] ?? []);

	if (oids.length > 0 && oids.length === failures.length) {
		return { type: "missing", oids } as const;
	}
	if (failures.some((line) => transient.some((pattern) => pattern.test(line)))) {
		return { type: "transient" } as const;
	}
	return { type: "other" } as const;
};
