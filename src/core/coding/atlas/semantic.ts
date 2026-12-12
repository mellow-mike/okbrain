// Experimental, explicitly supplied local encoder. The normal Atlas import
// and readout never choose a model or connect to an embedding service.
import { createHash } from "node:crypto";
import { AtlasError, type Atlas } from "./store.ts";
import { cosine, normalize, splitIdentifier } from "./text.ts";

export interface SemanticEncoder {
  /** A stable identity including the model revision and encoding settings. */
  model: string;
  embed: (texts: string[], signal?: AbortSignal) => Promise<number[][]>;
}

export interface SemanticStats { units: number; embedded: number }

interface Declaration { id: number; name: string; gist: string; header: string }
const maxHits = 4;
const minimumCosine = 0.25;

function description({ name, gist, header }: Declaration): string {
  // Atlas stores the declaration line and the leading comment's first sentence.
  // Keep names and parameters as words. Drop inline bodies and assignments.
  const [signature, comment] = gist.split(" — ", 2);
  const words = (text: string) => splitIdentifier(text).join(" ").toLowerCase();
  const params = /\(([^)]*)\)/u.exec(signature!.split(/[={]/u, 1)[0]!)?.[1] ?? "";
  const context = comment || (!header.startsWith("Declares ") && header !== gist ? header : "");
  return [words(name), context, words(params)].filter(Boolean).join(". ");
}

async function encode(encoder: SemanticEncoder, texts: string[], signal?: AbortSignal): Promise<Float32Array[]> {
  const vectors = await encoder.embed(texts, signal);
  signal?.throwIfAborted();
  if (vectors.length !== texts.length) throw new AtlasError("Local encoder returned the wrong number of vectors.");
  return vectors.map((row) => {
    if (!Array.isArray(row) || !row.length || row.length > 8192 || !row.every(Number.isFinite))
      throw new AtlasError("Invalid local embedding.");
    const vector = Float32Array.from(row);
    const norm = normalize(vector);
    if (!norm || !Number.isFinite(norm)) throw new AtlasError("Invalid local embedding magnitude.");
    return vector;
  });
}

const indexed = (atlas: Atlas) => atlas.get("SELECT 1 FROM sqlite_master WHERE type='table' AND name='semantic_units'");

/** Run inside the import's publication transaction. Deleted units lose their
 * links via CASCADE. Changed files can reuse unchanged declarations by hash. */
export async function refreshSemantic(atlas: Atlas, encoder?: SemanticEncoder, signal?: AbortSignal): Promise<SemanticStats | undefined> {
  if (!encoder && !indexed(atlas)) return;
  let stats: SemanticStats | undefined;
  if (encoder) {
    atlas.db.exec(`
      CREATE TABLE IF NOT EXISTS semantic_vectors(
        hash TEXT PRIMARY KEY, model TEXT NOT NULL, vector BLOB NOT NULL
      ) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS semantic_units(
        unit INTEGER PRIMARY KEY REFERENCES units(id) ON DELETE CASCADE, hash TEXT NOT NULL
      );
    `);
    using select = atlas.prepare<Declaration>(`
      SELECT u.id, u.name, u.gist, CASE WHEN u.ord=0 THEN f.gist ELSE '' END AS header
      FROM units u JOIN files f ON f.id=u.file
      LEFT JOIN semantic_units s ON s.unit=u.id LEFT JOIN semantic_vectors v ON v.hash=s.hash
      WHERE u.kind='symbol' AND u.id > ? AND (v.model IS NULL OR v.model != ?)
      ORDER BY u.id LIMIT 32`);
    using exists = atlas.prepare("SELECT 1 FROM semantic_vectors WHERE hash=?");
    using store = atlas.prepare("INSERT INTO semantic_vectors(hash,model,vector) VALUES(?,?,?)");
    using bind = atlas.prepare("INSERT OR REPLACE INTO semantic_units(unit,hash) VALUES(?,?)");
    let bytes = atlas.get<{ bytes: number }>(
      "SELECT length(vector) AS bytes FROM semantic_vectors WHERE model=? LIMIT 1", encoder.model)?.bytes;
    let cursor = 0;
    let embedded = 0;
    for (;;) {
      signal?.throwIfAborted();
      const batch = select.all(cursor, encoder.model);
      if (!batch.length) break;
      const missing = new Map<string, string>();
      for (const entry of batch) {
        const text = description(entry);
        const hash = createHash("sha256").update(JSON.stringify([encoder.model, text])).digest("hex");
        if (!exists.get(hash)) missing.set(hash, text);
        bind.run(entry.id, hash);
        cursor = entry.id;
      }
      if (missing.size) {
        const vectors = await encode(encoder, [...missing.values()], signal);
        for (const [i, hash] of [...missing.keys()].entries()) {
          const vector = vectors[i]!;
          bytes ??= vector.byteLength;
          if (vector.byteLength !== bytes) throw new AtlasError("Local embedding dimensions changed. Use a new model ID and rebuild.");
          store.run(hash, encoder.model, new Uint8Array(vector.buffer));
        }
        embedded += vectors.length;
      }
    }
    stats = { units: atlas.get<{ n: number }>("SELECT count(*) AS n FROM semantic_units")!.n, embedded };
  }
  atlas.run("DELETE FROM semantic_vectors WHERE hash NOT IN (SELECT hash FROM semantic_units)");
  return stats;
}

/** Rank just a few credible matches before the ordinary tracking, scope,
 * slot and byte-budget checks. No source is added directly to the prompt. */
export async function semanticHits(
  atlas: Atlas, encoder: SemanticEncoder, query: string, allowedRow: (id: number) => number | undefined,
): Promise<Map<number, number>> {
  if (!indexed(atlas) || !atlas.get("SELECT 1 FROM semantic_vectors WHERE model=? LIMIT 1", encoder.model)) return new Map();
  const [target] = await encode(encoder, [query]);
  using select = atlas.prepare<{ unit: number; vector: Uint8Array }>(`
    SELECT s.unit, v.vector FROM semantic_units s JOIN semantic_vectors v ON v.hash=s.hash
    WHERE v.model=? ORDER BY s.unit`);
  const hits: [number, number][] = [];
  for (const { unit, vector } of select.iterate(encoder.model)) {
    const row = allowedRow(unit);
    if (row === undefined) continue;
    if (vector.byteLength !== target!.byteLength) throw new AtlasError("Local embedding dimensions changed. Use a new model ID and rebuild.");
    const score = cosine(target!, new Float32Array(vector.buffer, vector.byteOffset, target!.length));
    if (!Number.isFinite(score) || score < minimumCosine || (hits.length === maxHits && score <= hits.at(-1)![1])) continue;
    hits.push([row, score]);
    hits.sort((a, b) => b[1] - a[1]);
    if (hits.length > maxHits) hits.pop();
  }
  return new Map(hits);
}
