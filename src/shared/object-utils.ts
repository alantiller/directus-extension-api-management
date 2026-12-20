import { FORBIDDEN_PATH_SEGMENTS } from './constants.js';

export function isPlainObject(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function deepClone<T>(value: T): T {
	if (value === null || typeof value !== 'object') {
		return value;
	}

	if (value instanceof Date) {
		return new Date(value.getTime()) as unknown as T;
	}

	if (Array.isArray(value)) {
		return value.map((item) => deepClone(item)) as unknown as T;
	}

	const clone: Record<string, unknown> = {};
	for (const [k, v] of Object.entries(value)) {
		if (FORBIDDEN_PATH_SEGMENTS.has(k)) continue;
		clone[k] = deepClone(v);
	}
	return clone as T;
}

/**
 * Splits a dot-path safely, supporting array wildcards (`items[].email` or `items.*.email`).
 * Returns null if any segment threatens prototype pollution.
 */
export function parsePath(pathExpr: string): string[] | null {
	if (!pathExpr || typeof pathExpr !== 'string') return null;

	const normalized = pathExpr
		.trim()
		.replace(/\[\]/g, '.*')
		.replace(/\[(\d+)\]/g, '.$1')
		.replace(/^\.+|\.+$/g, '');

	if (!normalized) return null;

	const segments = normalized.split('.').filter((s) => s.length > 0);
	for (const seg of segments) {
		if (FORBIDDEN_PATH_SEGMENTS.has(seg)) {
			return null;
		}
	}

	return segments;
}

export function getByPath(target: unknown, pathExpr: string): unknown {
	if (pathExpr === '$') return target;
	const segments = parsePath(pathExpr);
	if (!segments) return undefined;

	let current: unknown = target;
	for (let i = 0; i < segments.length; i++) {
		const seg = segments[i]!;
		if (current === null || current === undefined) return undefined;

		if (seg === '*') {
			if (!Array.isArray(current)) return undefined;
			const rest = segments.slice(i + 1).join('.');
			if (!rest) return current;
			return current.map((item) => getByPath(item, rest));
		}

		if (Array.isArray(current)) {
			const idx = Number(seg);
			if (!Number.isInteger(idx) || idx < 0 || idx >= current.length) return undefined;
			current = current[idx];
		} else if (isPlainObject(current)) {
			if (!Object.prototype.hasOwnProperty.call(current, seg)) return undefined;
			current = current[seg];
		} else {
			return undefined;
		}
	}

	return current;
}

export function hasPath(target: unknown, pathExpr: string): boolean {
	if (pathExpr === '$') return target !== undefined;
	const segments = parsePath(pathExpr);
	if (!segments) return false;

	let current: unknown = target;
	for (let i = 0; i < segments.length; i++) {
		const seg = segments[i]!;
		if (current === null || current === undefined) return false;

		if (seg === '*') {
			if (!Array.isArray(current)) return false;
			const rest = segments.slice(i + 1).join('.');
			if (!rest) return current.length > 0;
			return current.some((item) => hasPath(item, rest));
		}

		if (Array.isArray(current)) {
			const idx = Number(seg);
			if (!Number.isInteger(idx) || idx < 0 || idx >= current.length) return false;
			current = current[idx];
		} else if (isPlainObject(current)) {
			if (!Object.prototype.hasOwnProperty.call(current, seg)) return false;
			current = current[seg];
		} else {
			return false;
		}
	}

	return true;
}

export function setByPath(target: Record<string, unknown>, pathExpr: string, value: unknown): boolean {
	const segments = parsePath(pathExpr);
	if (!segments || segments.length === 0) return false;

	let current: Record<string, unknown> = target;
	for (let i = 0; i < segments.length - 1; i++) {
		const seg = segments[i]!;
		if (seg === '*') return false;
		const existing = current[seg];
		if (!isPlainObject(existing)) {
			current[seg] = {};
		}
		current = current[seg] as Record<string, unknown>;
	}

	const last = segments[segments.length - 1]!;
	if (last === '*') return false;
	current[last] = value;
	return true;
}

/**
 * Deletes a dot-path from an object or array of objects.
 * Supports:
 *  - Exact path: `user.password`
 *  - Array wildcard: `items[].secret` or `items.*.secret`
 *  - Recursive wildcard anywhere: `*.password` or `**.password` (removes key at any nesting depth!)
 */
export function deleteByPath(target: unknown, pathExpr: string): void {
	const trimmed = pathExpr.trim();
	if (!trimmed) return;

	// Recursive key removal: `**.secret` or `*.*.secret` convenience `**:key`
	if (trimmed.startsWith('**.')) {
		const keyName = trimmed.slice(3);
		if (!keyName || FORBIDDEN_PATH_SEGMENTS.has(keyName)) return;
		deleteKeyRecursively(target, keyName);
		return;
	}

	const segments = parsePath(trimmed);
	if (!segments || segments.length === 0) return;

	deleteSegments(target, segments, 0);
}

function deleteKeyRecursively(node: unknown, keyName: string): void {
	if (Array.isArray(node)) {
		for (const item of node) deleteKeyRecursively(item, keyName);
		return;
	}
	if (!isPlainObject(node)) return;

	if (Object.prototype.hasOwnProperty.call(node, keyName)) {
		delete node[keyName];
	}
	for (const val of Object.values(node)) {
		deleteKeyRecursively(val, keyName);
	}
}

function deleteSegments(node: unknown, segments: string[], index: number): void {
	if (node === null || node === undefined || index >= segments.length) return;

	const seg = segments[index]!;
	const isLast = index === segments.length - 1;

	if (Array.isArray(node)) {
		if (seg === '*') {
			if (isLast) return;
			for (const item of node) {
				deleteSegments(item, segments, index + 1);
			}
			return;
		}
		const numIdx = Number(seg);
		if (Number.isInteger(numIdx) && numIdx >= 0 && numIdx < node.length) {
			if (isLast) {
				node.splice(numIdx, 1);
			} else {
				deleteSegments(node[numIdx], segments, index + 1);
			}
		} else {
			// Apply segment to every element in a top-level array (e.g. Flow returning array of items and denylisting "password")
			for (const item of node) {
				deleteSegments(item, segments, index);
			}
		}
		return;
	}

	if (!isPlainObject(node)) return;

	if (seg === '*') {
		for (const key of Object.keys(node)) {
			if (isLast) {
				delete node[key];
			} else {
				deleteSegments(node[key], segments, index + 1);
			}
		}
		return;
	}

	if (!Object.prototype.hasOwnProperty.call(node, seg)) return;

	if (isLast) {
		delete node[seg];
	} else {
		deleteSegments(node[seg], segments, index + 1);
	}
}

/**
 * Picks ONLY the specified dot-paths from an object or an array of objects.
 * Supports nested objects, `items[].id`, and top-level arrays (picks specified fields on each item).
 */
export function pickByPaths(source: unknown, paths: string[]): unknown {
	if (source === null || source === undefined) return source;

	if (Array.isArray(source)) {
		return source.map((item) => (isPlainObject(item) ? pickObjectByPaths(item, paths) : item));
	}

	if (!isPlainObject(source)) {
		return source;
	}

	return pickObjectByPaths(source, paths);
}

function pickObjectByPaths(source: Record<string, unknown>, paths: string[]): Record<string, unknown> {
	const result: Record<string, unknown> = {};

	for (const rawPath of paths) {
		const segments = parsePath(rawPath);
		if (!segments || segments.length === 0) continue;
		pickSegments(source, result, segments, 0);
	}

	return result;
}

function pickSegments(
	source: Record<string, unknown>,
	target: Record<string, unknown>,
	segments: string[],
	index: number,
): void {
	const seg = segments[index]!;
	const isLast = index === segments.length - 1;

	if (seg === '*') {
		for (const key of Object.keys(source)) {
			if (FORBIDDEN_PATH_SEGMENTS.has(key)) continue;
			const val = source[key];
			if (isLast) {
				target[key] = deepClone(val);
			} else if (isPlainObject(val)) {
				if (!isPlainObject(target[key])) target[key] = {};
				pickSegments(val, target[key] as Record<string, unknown>, segments, index + 1);
			}
		}
		return;
	}

	if (!Object.prototype.hasOwnProperty.call(source, seg)) return;
	const val = source[seg];

	if (isLast) {
		target[seg] = deepClone(val);
		return;
	}

	const nextSeg = segments[index + 1];

	if (Array.isArray(val) && nextSeg === '*') {
		const restSegments = segments.slice(index + 2);
		if (restSegments.length === 0) {
			target[seg] = deepClone(val);
			return;
		}
		const existingArr = Array.isArray(target[seg]) ? (target[seg] as unknown[]) : [];
		const nextArr = val.map((item, idx) => {
			if (!isPlainObject(item)) return deepClone(item);
			const targetItem = isPlainObject(existingArr[idx]) ? (existingArr[idx] as Record<string, unknown>) : {};
			pickSegments(item, targetItem, restSegments, 0);
			return targetItem;
		});
		target[seg] = nextArr;
		return;
	}

	if (isPlainObject(val)) {
		if (!isPlainObject(target[seg])) {
			target[seg] = {};
		}
		pickSegments(val, target[seg] as Record<string, unknown>, segments, index + 1);
	}
}

/**
 * Transforms values at a dot-path (including wildcard array paths or top-level arrays).
 */
export function transformByPath(
	target: unknown,
	pathExpr: string,
	transformer: (value: unknown) => unknown,
): void {
	const trimmed = pathExpr.trim();
	if (!trimmed) return;

	if (trimmed.startsWith('**.')) {
		const keyName = trimmed.slice(3);
		if (!keyName || FORBIDDEN_PATH_SEGMENTS.has(keyName)) return;
		transformKeyRecursively(target, keyName, transformer);
		return;
	}

	const segments = parsePath(trimmed);
	if (!segments || segments.length === 0) return;

	transformSegments(target, segments, 0, transformer);
}

function transformKeyRecursively(
	node: unknown,
	keyName: string,
	transformer: (value: unknown) => unknown,
): void {
	if (Array.isArray(node)) {
		for (const item of node) transformKeyRecursively(item, keyName, transformer);
		return;
	}
	if (!isPlainObject(node)) return;

	for (const [k, v] of Object.entries(node)) {
		if (k === keyName) {
			node[k] = transformer(v);
		} else {
			transformKeyRecursively(v, keyName, transformer);
		}
	}
}

function transformSegments(
	node: unknown,
	segments: string[],
	index: number,
	transformer: (value: unknown) => unknown,
): void {
	if (node === null || node === undefined || index >= segments.length) return;

	const seg = segments[index]!;
	const isLast = index === segments.length - 1;

	if (Array.isArray(node)) {
		if (seg === '*') {
			if (isLast) {
				for (let i = 0; i < node.length; i++) {
					node[i] = transformer(node[i]);
				}
			} else {
				for (const item of node) {
					transformSegments(item, segments, index + 1, transformer);
				}
			}
			return;
		}
		const idx = Number(seg);
		if (Number.isInteger(idx) && idx >= 0 && idx < node.length) {
			if (isLast) {
				node[idx] = transformer(node[idx]);
			} else {
				transformSegments(node[idx], segments, index + 1, transformer);
			}
		} else {
			for (const item of node) {
				transformSegments(item, segments, index, transformer);
			}
		}
		return;
	}

	if (!isPlainObject(node)) return;

	if (seg === '*') {
		for (const key of Object.keys(node)) {
			if (isLast) {
				node[key] = transformer(node[key]);
			} else {
				transformSegments(node[key], segments, index + 1, transformer);
			}
		}
		return;
	}

	if (!Object.prototype.hasOwnProperty.call(node, seg)) return;

	if (isLast) {
		node[seg] = transformer(node[seg]);
	} else {
		transformSegments(node[seg], segments, index + 1, transformer);
	}
}

/**
 * Safely rename keys on an object or array of objects (`{ oldPath: newPath }`).
 */
export function renameFields(target: unknown, mapping: Record<string, string>): void {
	if (!mapping || Object.keys(mapping).length === 0) return;

	if (Array.isArray(target)) {
		for (const item of target) {
			if (isPlainObject(item)) renameFieldsOnObject(item, mapping);
		}
		return;
	}

	if (isPlainObject(target)) {
		renameFieldsOnObject(target, mapping);
	}
}

function renameFieldsOnObject(obj: Record<string, unknown>, mapping: Record<string, string>): void {
	for (const [fromPath, toPath] of Object.entries(mapping)) {
		if (!fromPath || !toPath || fromPath === toPath) continue;
		if (!hasPath(obj, fromPath)) continue;
		const val = getByPath(obj, fromPath);
		deleteByPath(obj, fromPath);
		setByPath(obj, toPath, val);
	}
}
