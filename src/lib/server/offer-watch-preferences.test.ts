import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WatchPreferences } from '#lib/offer-watch.ts';
import { GET, PUT } from '../../routes/api/offer-watch/+server';
import { resetCryptoStateForTests } from './crypto';
import { closeDatabaseForTests, getDatabase } from './database';
import { runAsTenant } from './tenant';

const url = new URL('http://localhost/api/offer-watch');

async function read(): Promise<WatchPreferences> {
	const response = await GET({} as never);
	expect(response.status).toBe(200);
	expect(response.headers.get('cache-control')).toContain('no-store');
	return response.json();
}

function put(input: unknown, origin = url.origin) {
	const request = new Request(url, {
		method: 'PUT',
		headers: { 'content-type': 'application/json', origin },
		body: JSON.stringify(input)
	});
	return PUT({ request, url } as never);
}

describe.sequential('offer watch preferences', () => {
	let directory: string;
	beforeEach(() => {
		directory = mkdtempSync(join(tmpdir(), 'chipdue-watch-'));
		vi.stubEnv('CARDDUE_DATA_DIR', directory);
		vi.stubEnv('CARDDUE_MODE', 'local');
		closeDatabaseForTests();
		resetCryptoStateForTests();
	});

	afterEach(() => {
		closeDatabaseForTests();
		resetCryptoStateForTests();
		vi.unstubAllEnvs();
		rmSync(directory, { recursive: true, force: true });
	});

	it('isolates encrypted preferences from other tenants and the bonus pipeline', async () => {
		const initial = await read();
		expect(initial.preferences).toEqual({});
		const preferences = { 'test-card': 'watch', another_card: 'earned', third: 'hidden' };
		const response = await put({ ...initial, preferences });
		expect(response.status).toBe(200);
		const saved = await response.json();
		expect(saved.revision).not.toBe(initial.revision);
		expect(saved.preferences).toEqual(preferences);
		closeDatabaseForTests();
		expect(await read()).toEqual(saved);

		const database = getDatabase();
		const stored = database
			.prepare<[], { key: string; value: string }>('SELECT key, value FROM metadata')
			.all();
		expect(stored).toEqual([
			{ key: expect.stringMatching(/^offer_watch_v1:/), value: expect.stringMatching(/^v1\./) }
		]);
		expect(JSON.stringify(stored)).not.toContain('test-card');
		expect(database.prepare('SELECT id FROM cards').all()).toEqual([]);

		await runAsTenant('10000000-0000-4000-8000-000000000001', async () => {
			const second = await read();
			expect(second.preferences).toEqual({});
			expect(second.revision).not.toBe(initial.revision);
			expect((await put(saved)).status).toBe(409);
			expect((await put({ ...second, preferences: { other: 'watch' } })).status).toBe(200);
			// A valid encrypted value copied from another tenant fails closed.
			database
				.prepare('UPDATE metadata SET value = ? WHERE value <> ?')
				.run(stored[0].value, stored[0].value);
			expect((await GET({} as never)).status).toBe(500);
		});
		expect(await read()).toEqual(saved);
	});

	it('rejects concurrent initial and replacement writes, even after clearing the list', async () => {
		const initial = await read();
		let latest = initial;
		for (let attempt = 0; attempt < 2; attempt++) {
			const results = await Promise.all(
				['watch', 'hidden'].map((state) =>
					put({ revision: latest.revision, preferences: { test: state } })
				)
			);
			expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
			latest = await results.find((r) => r.status === 200)!.json();
			expect(await read()).toEqual(latest);
		}
		const cleared = await put({ ...latest, preferences: {} });
		expect(cleared.status).toBe(200);
		expect((await read()).preferences).toEqual({});
		expect((await put(initial)).status).toBe(409);
		expect((await put(latest)).status).toBe(409);
	});

	it('rejects cross-origin writes, extra fields, invalid product IDs, states and oversized lists', async () => {
		const initial = await read();
		expect((await put(initial, 'https://elsewhere.example')).status).toBe(403);
		expect((await put({ ...initial, url: 'https://elsewhere.example' })).status).toBe(400);
		for (const id of [
			'',
			'UpperCase',
			'a'.repeat(81),
			'https://test.example',
			'__proto__',
			'prototype',
			'constructor'
		]) {
			expect((await put({ ...initial, preferences: { [id]: 'watch' } })).status).toBe(400);
		}
		for (const preferences of [
			{ test: 'pending' },
			[],
			null,
			Object.fromEntries(Array.from({ length: 351 }, (_, i) => [String(i), 'hidden']))
		]) {
			expect((await put({ ...initial, preferences })).status).toBe(400);
		}
		expect(await read()).toEqual(initial);
	});
});
