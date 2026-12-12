// Membership grants access to the common record, not general access to a host. These optional
// allowances are for a single workspace and direction. Even a funded request still requires acceptance.
import type { Member } from "./protocol.ts";
export type Scope = string;
export type Allowances = Record<string, { left: number; until: number }>;
export function scope(value: unknown) {
	if (typeof value !== "string" || !/^[a-z][a-z0-9-]{0,49}$/.test(value) || Object.hasOwn(Object.prototype, value))
		throw Error("Unknown capability");
	return value;
}
export function grant(member: Member, key: Scope, left: number, now: number, days: number) {
	if (member.revoked || member.until <= now) throw Error("Choose a current contributor");
	member.allowances ??= {};
	member.allowances[key] = { left, until: Math.min(member.until, now + days * 86400000) };
}
export function use(member: Member, key: Scope, now: number) {
	if (member.role === "owner") return;
	const allowance = member.allowances?.[key];
	if (!allowance || allowance.until <= now || allowance.left < 1) throw Error(`Ask the host for a ${key} allowance`);
	allowance.left--;
}
