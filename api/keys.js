import { del, list, put } from '@vercel/blob';
import { randomUUID } from 'node:crypto';

const KEYS_PREFIX = '__aird_keys__/';
const MAX_KEY_LENGTH = 16 * 1024;
const MAX_LABEL_LENGTH = 120;
const NO_STORE_HEADERS = { 'Cache-Control': 'no-store' };

async function listKeyBlobs(prefix = KEYS_PREFIX) {
  const blobs = [];
  let cursor;
  let hasMore = true;

  while (hasMore) {
    const page = await list({ prefix, limit: 1000, cursor });
    blobs.push(...page.blobs);
    cursor = page.cursor;
    hasMore = Boolean(page.hasMore && cursor);
  }

  return blobs;
}

function readEnvKeys() {
  const entries = [];
  const namedVars = [
    {
      id: 'env-openrouter',
      label: 'OpenRouter API',
      value: process.env.OPENROUTER_API_KEY ?? process.env.OPENROUTER_KEY,
    },
    {
      id: 'env-groq',
      label: 'Grok API',
      value: process.env.GROQ_API_KEY ?? process.env.GROQ_KEY ?? process.env.GROK_API_KEY,
    },
  ];

  for (const entry of namedVars) {
    const trimmed = typeof entry.value === 'string' ? entry.value.trim() : '';
    if (trimmed) {
      entries.push({ id: entry.id, label: entry.label, value: trimmed, source: 'env' });
    }
  }

  if (process.env.HARDCODED_KEYS_JSON) {
    try {
      const parsed = JSON.parse(process.env.HARDCODED_KEYS_JSON);
      if (Array.isArray(parsed)) {
        parsed.forEach((item, index) => {
          const val = typeof item?.value === 'string' ? item.value.trim() : '';
          if (val) {
            entries.push({
              id: `env-json-${index}`,
              label: typeof item?.label === 'string' ? item.label.trim() : '',
              value: val,
              source: 'env',
            });
          }
        });
      }
    } catch {
      // Ignore malformed HARDCODED_KEYS_JSON
    }
  }

  return entries;
}

export async function GET() {
  const envKeys = readEnvKeys();

  if (!process.env.BLOB_READ_WRITE_TOKEN) {
    return Response.json({ blobEnabled: false, envKeys, keys: [] }, { headers: NO_STORE_HEADERS });
  }

  try {
    const blobs = await listKeyBlobs();
    const records = await Promise.all(
      blobs
        .filter((blob) => blob.pathname.endsWith('.json'))
        .map(async (blob) => {
          try {
            const res = await fetch(blob.url, { cache: 'no-store' });
            if (!res.ok) return null;
            const data = await res.json();
            if (!data || typeof data.id !== 'string' || typeof data.value !== 'string') {
              return null;
            }
            return {
              id: data.id,
              label: typeof data.label === 'string' ? data.label : '',
              value: data.value,
              createdAt: typeof data.createdAt === 'string' ? data.createdAt : blob.uploadedAt.toISOString(),
            };
          } catch {
            return null;
          }
        }),
    );

    const keys = records
      .filter(Boolean)
      .toSorted((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));

    return Response.json({ blobEnabled: true, envKeys, keys }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : 'Failed to load saved keys.' },
      { status: 500 },
    );
  }
}

export async function POST(request) {
  if (!process.env.BLOB_READ_WRITE_TOKEN) {
    return Response.json(
      { error: 'Blob storage is not configured.' },
      { status: 503 },
    );
  }

  try {
    const body = await request.json();
    const rawValue = typeof body?.value === 'string' ? body.value.trim() : '';
    const rawLabel = typeof body?.label === 'string' ? body.label.trim() : '';

    if (!rawValue) {
      return Response.json({ error: 'Key value is required.' }, { status: 400 });
    }
    if (rawValue.length > MAX_KEY_LENGTH) {
      return Response.json({ error: 'Key value is too long.' }, { status: 400 });
    }

    const id = randomUUID();
    const record = {
      id,
      label: rawLabel.slice(0, MAX_LABEL_LENGTH),
      value: rawValue,
      createdAt: new Date().toISOString(),
    };

    await put(`${KEYS_PREFIX}${id}.json`, JSON.stringify(record), {
      access: 'public',
      contentType: 'application/json',
      addRandomSuffix: false,
      allowOverwrite: true,
    });

    return Response.json({ key: record }, { status: 201, headers: NO_STORE_HEADERS });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : 'Failed to save key.' },
      { status: 400 },
    );
  }
}

export async function DELETE(request) {
  if (!process.env.BLOB_READ_WRITE_TOKEN) {
    return Response.json(
      { error: 'Blob storage is not configured.' },
      { status: 503 },
    );
  }

  const { searchParams } = new URL(request.url);
  const id = searchParams.get('id')?.trim() ?? '';

  if (!id || !/^[a-zA-Z0-9-]+$/.test(id)) {
    return Response.json({ error: 'Invalid key id.' }, { status: 400 });
  }

  try {
    const targetPath = `${KEYS_PREFIX}${id}.json`;
    const blobs = await listKeyBlobs(targetPath);
    const urls = blobs.filter((blob) => blob.pathname === targetPath).map((blob) => blob.url);

    if (urls.length > 0) {
      await del(urls);
    }

    return Response.json({ deleted: true }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : 'Failed to delete key.' },
      { status: 400 },
    );
  }
}
