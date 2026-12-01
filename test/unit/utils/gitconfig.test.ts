import { describe, expect, it } from "vitest";
import { gitConfigEnv } from "../../../src/utils/gitconfig.ts";

describe("gitConfigEnv", () => {
	it("passes config entries through GIT_CONFIG_* variables", () => {
		expect(
			gitConfigEnv({ PATH: "/bin" }, [
				["http.extraHeader", "Authorization: Basic abc"],
				["lfs.url", "https://example.com/lfs"],
			]),
		).toEqual({
			PATH: "/bin",
			GIT_CONFIG_COUNT: "2",
			GIT_CONFIG_KEY_0: "http.extraHeader",
			GIT_CONFIG_VALUE_0: "Authorization: Basic abc",
			GIT_CONFIG_KEY_1: "lfs.url",
			GIT_CONFIG_VALUE_1: "https://example.com/lfs",
		});
	});

	it("appends after config already present in the environment", () => {
		const env = { GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "gc.auto", GIT_CONFIG_VALUE_0: "0" };

		expect(gitConfigEnv(env, [["http.extraHeader", "Authorization: Basic abc"]])).toEqual({
			...env,
			GIT_CONFIG_COUNT: "2",
			GIT_CONFIG_KEY_1: "http.extraHeader",
			GIT_CONFIG_VALUE_1: "Authorization: Basic abc",
		});
	});

	it("leaves the environment without config entries when none are given", () => {
		expect(gitConfigEnv({ PATH: "/bin" }, [])).toEqual({ PATH: "/bin", GIT_CONFIG_COUNT: "0" });
	});
});
