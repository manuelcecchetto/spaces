// Secrets: the keys of outside services a space's updater signs in with.
//
// They are kept in one file of the home that only this user can read, outside the app's repository and outside
// every conversation: the agent asks for one by name, the person types it into a card, and it comes here. The agent
// is told that it is stored, never what it is.
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { HOME } from "./home.ts";
import { publish, seed } from "./topics.ts";

const FILE = join(HOME, "secrets.json");
const NAME = /^[a-z0-9][a-z0-9._-]*$/;

export function checkSecretName(name: unknown): asserts name is string {
	if (typeof name !== "string" || !NAME.test(name))
		throw new Error(`a secret's name is lowercase letters, digits and dashes, such as "openweather"; got ${JSON.stringify(name)}`);
}

function read(): Record<string, string> {
	if (!existsSync(FILE)) return {};
	try {
		return JSON.parse(readFileSync(FILE, "utf8")) as Record<string, string>;
	} catch (error) {
		console.error(`secrets.json is not valid JSON and is ignored: ${String(error)}`);
		return {};
	}
}

export const getSecret = (name: string): string | undefined => read()[name];

/** The names that hold a secret. */
export const secretNames = (): string[] => Object.keys(read()).sort();

function write(secrets: Record<string, string>): void {
	writeFileSync(FILE, `${JSON.stringify(secrets, null, 2)}\n`, { mode: 0o600 });
	chmodSync(FILE, 0o600);
	publish("secrets", secretNames());
}

/** Told the name of each secret stored, so what uses it (an updater failing for want of it) can try again. */
const listeners: ((name: string) => void)[] = [];
export const onSecretSet = (listener: (name: string) => void): void => void listeners.push(listener);

export function setSecret(name: string, value: string): void {
	checkSecretName(name);
	if (value.trim() === "") throw new Error("A secret cannot be empty.");
	write({ ...read(), [name]: value.trim() });
	for (const listener of listeners) listener(name);
}

/** An updater renewed a secret it holds (`setSecret` in update-run.ts): nobody is told, or it would set itself off. */
export function replaceSecret(name: string, value: string): string {
	if (getSecret(name) === undefined) throw new Error(`The secret "${name}" is no longer stored.`);
	if (value.trim() === "") throw new Error("A secret cannot be empty.");
	write({ ...read(), [name]: value.trim() });
	return value.trim();
}

export function removeSecret(name: string): void {
	const { [name]: _gone, ...rest } = read();
	write(rest);
}

/** The topic `secrets`: the names that hold one, never the values. */
export const seedSecrets = (): void => seed("secrets", secretNames());
