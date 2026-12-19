import { z } from 'zod';
import type { WatchPreferences } from '#lib/offer-watch.ts';
import { cloudQuery } from './cloud-database';
import { decryptJson, encryptJson, privateFingerprint } from './crypto';
import { getDatabase } from './database';
import { AppError } from './errors';
import { getRuntimeMode } from './runtime';
import { tenantReference } from './tenant';

const offerId = z
	.string()
	.regex(/^[a-z0-9_-]{1,80}$/)
	.refine((key) => key !== 'constructor' && key !== 'prototype');

const preferencesSchema = z
	.unknown()
	// Check the raw object first because z.record silently strips __proto__.
	.refine(
		(value) =>
			value !== null &&
			typeof value === 'object' &&
			!Object.hasOwn(value, '__proto__') &&
			Object.keys(value).length <= 350
	)
	.pipe(z.record(offerId, z.enum(['watch', 'hidden', 'earned'])));

export const watchPreferencesSchema = z.strictObject({
	revision: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
	preferences: preferencesSchema
});

function metadataKey(): string {
	return `offer_watch_v1:${tenantReference()}`;
}

async function readMetadata(key: string): Promise<string | null> {
	const row =
		getRuntimeMode() === 'cloud'
			? (
					await cloudQuery<{ value: string }>(
						'SELECT value FROM public.carddue_metadata WHERE key = $1',
						[key]
					)
				)[0]
			: getDatabase()
					.prepare<[string], { value: string }>('SELECT value FROM metadata WHERE key = ?')
					.get(key);
	return row?.value ?? null;
}

function revisionFor(key: string, value: string | null): string {
	return privateFingerprint(value ?? '', `offer-watch-revision:${key}`);
}

export async function getWatchPreferences(): Promise<WatchPreferences> {
	const key = metadataKey();
	const stored = await readMetadata(key);
	const parsed = preferencesSchema.safeParse(
		stored === null ? {} : decryptJson<unknown>(stored, key)
	);
	if (!parsed.success) {
		throw new AppError('ENCRYPTED_DATA_UNREADABLE', 'Encrypted data could not be read.', 500);
	}
	return { revision: revisionFor(key, stored), preferences: parsed.data };
}

function conflict(): AppError {
	return new AppError(
		'OFFER_WATCH_CONFLICT',
		'Your offer list changed. Reload it and try again.',
		409
	);
}

export async function saveWatchPreferences(input: WatchPreferences): Promise<WatchPreferences> {
	const key = metadataKey();
	const previous = await readMetadata(key);
	if (revisionFor(key, previous) !== input.revision) throw conflict();

	// Compare the original ciphertext in the write itself so two simultaneous
	// saves of the same revision (including the first save) cannot both win.
	const next = encryptJson(input.preferences, key);
	let saved: number;
	if (getRuntimeMode() === 'cloud') {
		const rows = await cloudQuery(
			`INSERT INTO public.carddue_metadata AS current_value (key, value)
			 VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value
			 WHERE current_value.value = $3 RETURNING key`,
			[key, next, previous]
		);
		saved = rows.length;
	} else {
		saved = getDatabase()
			.prepare(
				`INSERT INTO metadata (key, value) VALUES (?, ?)
				 ON CONFLICT (key) DO UPDATE SET value = excluded.value WHERE metadata.value = ?`
			)
			.run(key, next, previous).changes;
	}
	if (saved !== 1) throw conflict();
	return { revision: revisionFor(key, next), preferences: input.preferences };
}
