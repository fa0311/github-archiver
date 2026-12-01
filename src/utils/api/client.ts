import LinkHeader from "http-link-header";
import z from "zod";
import type { GitConfig } from "../gitconfig.ts";

export type RepositoryMetadata = { url: URL; description?: string };

export type RepositoryLocator = {
	path: string;
	name: string;
	url: URL;
	description?: string;
	gitConfig: GitConfig;
};

export type ApiClient = {
	query: (url: string) => Promise<string[]>;
	parse: (value: string) => RepositoryMetadata;
	describe: (url: URL) => Promise<string | undefined>;
	gitConfig: (url: URL) => GitConfig;
};

export const gitAuthConfig = (url: URL, user: string, token: string): GitConfig => {
	const basic = Buffer.from(`${user}:${token}`).toString("base64");
	return [[`http.${url.origin}/.extraHeader`, `Authorization: Basic ${basic}`]];
};

const descriptionSchema = z.object({ description: z.string().nullable().optional() });

export const describeRepository = async (url: string | URL, headers: Headers): Promise<string | undefined> => {
	const response = await fetch(url, { headers });
	const body = await response.text();
	if (!response.ok) {
		throw new Error(`${url} failed: ${response.status} ${response.statusText}\n${body}`);
	}
	return descriptionSchema.parse(JSON.parse(body)).description ?? undefined;
};

export const pagination = async (url: string, headers: Headers) => {
	const pages: string[] = [];
	let next: string | undefined = url;
	while (next) {
		const response = await fetch(next, { headers });
		const body = await response.text();
		if (!response.ok) {
			throw new Error(`${next} failed: ${response.status} ${response.statusText}\n${body}`);
		}
		pages.push(body);
		next = (() => {
			const link = response.headers.get("link");
			if (link) {
				const [next] = LinkHeader.parse(link).rel("next");
				return next?.uri;
			} else {
				return undefined;
			}
		})();
	}
	return pages;
};
