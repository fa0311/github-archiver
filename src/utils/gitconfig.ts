export type GitConfig = [key: string, value: string][];

export const gitConfigEnv = (env: NodeJS.ProcessEnv, config: GitConfig) => {
	const offset = Number(env.GIT_CONFIG_COUNT ?? 0);
	const entries = config.flatMap(([key, value], index) => [
		[`GIT_CONFIG_KEY_${offset + index}`, key],
		[`GIT_CONFIG_VALUE_${offset + index}`, value],
	]);
	return { ...env, ...Object.fromEntries(entries), GIT_CONFIG_COUNT: String(offset + config.length) };
};
