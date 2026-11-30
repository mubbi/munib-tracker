import type { AyahLattice, LogprobMatrix, SpotterVocabIds } from "./types";

/**
 * CTC forced alignment (NF-3.24 step 2) — Viterbi over the ayah's piece
 * lattice, with optional blanks between pieces and free leading / trailing
 * audio. Pure; type-only imports (the eval script runs this exact file in Node).
 *
 * States: `N[p]` = at text position p after a blank / filler frame; `E[i]` = on
 * lattice edge i (emitting its piece, which may repeat over several frames);
 * plus a garbage state before and after the ayah, so a breath, the ta'awwudh or
 * silence around the ayah is not forced into it. The path must spell the whole
 * text, in order, with any segmentation the model prefers. Two equal pieces in a
 * row need a blank between them (CTC collapse).
 *
 * Scores are relative to each frame's best class (`lp − maxLp` ≤ 0), so the
 * alignment `score` is a log-likelihood ratio against "whatever the model liked
 * best here", divided by the number of pieces emitted — 0 at best, very negative
 * when the audio is a different passage.
 */

export type Emission = {
  /** Lattice edge index. */
  edge: number;
  pieceId: number;
  /** Text span [pos, end) the piece spells. */
  pos: number;
  end: number;
  /** First / last frame (inclusive). */
  startFrame: number;
  endFrame: number;
};

export type CtcAlignment = {
  emissions: Emission[];
  /** Σ relative log-prob over the aligned span ÷ pieces emitted (≤ 0). */
  score: number;
  timeSteps: number;
};

export type AlignOptions = {
  /** Relative score per garbage frame (≤ 0). 0 = leading / trailing audio is free. */
  garbagePenalty?: number;
};

const NEG = Number.NEGATIVE_INFINITY;

export function forceAlign(
  matrix: LogprobMatrix,
  lattice: AyahLattice,
  vocab: SpotterVocabIds,
  options: AlignOptions = {},
): CtcAlignment | null {
  const { logprobs, timeSteps: T, vocabSize: V } = matrix;
  const len = lattice.text.length;
  const edges = lattice.edges;
  const E = edges.length;
  if (T === 0 || len === 0 || E === 0) return null;
  // One shape check up front, so every index below stays inside its array: a
  // matrix / vocab / lattice that disagree is a programming error, not a take.
  if (logprobs.length < T * V) {
    throw new RangeError("forceAlign: logprob matrix is shorter than timeSteps × vocabSize");
  }
  if (vocab.blankId < 0 || vocab.blankId >= V || vocab.fillers.some((f) => f < 0 || f >= V)) {
    throw new RangeError("forceAlign: blank / filler id outside the model vocabulary");
  }
  const garbage = Math.min(0, options.garbagePenalty ?? 0);
  const nState = (p: number) => p;
  const eState = (i: number) => len + 1 + i;
  const G0 = len + 1 + E;
  const G1 = G0 + 1;
  const NS = G1 + 1;

  const endingAt: number[][] = Array.from({ length: len + 1 }, () => []);
  for (const [i, [pos, id, l]] of edges.entries()) {
    const ending = endingAt[pos + l];
    if (pos < 0 || l < 1 || ending === undefined || id < 0 || id >= V) {
      throw new RangeError(`forceAlign: lattice edge ${i} is outside the text or vocabulary`);
    }
    ending.push(i);
  }

  // Below, a read past an array (unreachable after the checks above) is an
  // impossible state: log-prob −∞, so it can only drop a path, never make one.
  const maxLp = new Float64Array(T);
  const stayLp = new Float64Array(T);
  for (let t = 0; t < T; t++) {
    const o = t * V;
    let m = NEG;
    for (let v = 0; v < V; v++) {
      const x = logprobs[o + v] ?? NEG;
      if (x > m) m = x;
    }
    let stay = logprobs[o + vocab.blankId] ?? NEG;
    for (const f of vocab.fillers) {
      const x = logprobs[o + f] ?? NEG;
      if (x > stay) stay = x;
    }
    maxLp[t] = m;
    stayLp[t] = stay - m;
  }
  const edgeEmit = (i: number, t: number): number => {
    const edge = edges[i];
    const max = maxLp[t];
    if (edge === undefined || max === undefined) return NEG;
    return (logprobs[t * V + edge[1]] ?? NEG) - max;
  };
  const emitOf = (s: number, t: number): number => {
    if (s <= len) return stayLp[t] ?? NEG;
    if (s >= G0) return garbage;
    return edgeEmit(s - len - 1, t);
  };

  const back = new Int32Array(T * NS).fill(-1);
  let prev = new Float64Array(NS).fill(NEG);
  let cur = new Float64Array(NS);
  // Frame 0: garbage, the leading blank, or a first piece.
  prev[G0] = garbage;
  prev[nState(0)] = stayLp[0] ?? NEG;
  for (const [i, [pos]] of edges.entries()) {
    if (pos === 0) {
      prev[eState(i)] = edgeEmit(i, 0);
      back[eState(i)] = G0;
    }
  }

  // Best and best-with-a-different-piece among edges ending at each position.
  const topVal = new Float64Array(len + 1);
  const topIdx = new Int32Array(len + 1);
  const secVal = new Float64Array(len + 1);
  const secIdx = new Int32Array(len + 1);

  for (let t = 1; t < T; t++) {
    const row = t * NS;
    const prevG0 = prev[G0] ?? NEG;
    const stayT = stayLp[t] ?? NEG;
    cur.fill(NEG);
    for (let p = 0; p <= len; p++) {
      const ending = endingAt[p];
      if (ending === undefined) break;
      let tv = NEG;
      let ti = -1;
      for (const i of ending) {
        const v = prev[eState(i)] ?? NEG;
        if (v > tv) {
          tv = v;
          ti = i;
        }
      }
      let sv = NEG;
      let si = -1;
      const topEdge = ti >= 0 ? edges[ti] : undefined;
      if (topEdge !== undefined) {
        const topId = topEdge[1];
        for (const i of ending) {
          const edge = edges[i];
          const v = prev[eState(i)] ?? NEG;
          if (edge !== undefined && edge[1] !== topId && v > sv) {
            sv = v;
            si = i;
          }
        }
      }
      topVal[p] = tv;
      topIdx[p] = ti;
      secVal[p] = sv;
      secIdx[p] = si;
    }

    cur[G0] = prevG0 + garbage;
    back[row + G0] = G0;

    for (let p = 0; p <= len; p++) {
      let best = prev[nState(p)] ?? NEG;
      let from = nState(p);
      if (p === 0 && prevG0 > best) {
        best = prevG0;
        from = G0;
      }
      const top = topVal[p];
      const topI = topIdx[p];
      if (top !== undefined && topI !== undefined && top > best) {
        best = top;
        from = eState(topI);
      }
      if (best === NEG) continue;
      cur[nState(p)] = best + stayT;
      back[row + nState(p)] = from;
    }

    for (let i = 0; i < E; i++) {
      const edge = edges[i];
      if (edge === undefined) break;
      const [pos, id] = edge;
      const s = eState(i);
      let best = prev[s] ?? NEG;
      let from = s;
      const atPos = prev[nState(pos)] ?? NEG;
      if (atPos > best) {
        best = atPos;
        from = nState(pos);
      }
      if (pos === 0 && prevG0 > best) {
        best = prevG0;
        from = G0;
      }
      // −1 is the existing "no edge" marker: a missing slot offers no transition.
      const topI = topIdx[pos] ?? -1;
      const topEdge = topI >= 0 ? edges[topI] : undefined;
      const useTop = topEdge !== undefined && topEdge[1] !== id;
      const direct = (useTop ? topVal[pos] : secVal[pos]) ?? NEG;
      const directIdx = (useTop ? topI : secIdx[pos]) ?? -1;
      if (directIdx >= 0 && direct > best) {
        best = direct;
        from = eState(directIdx);
      }
      if (best === NEG) continue;
      cur[s] = best + edgeEmit(i, t);
      back[row + s] = from;
    }

    let g1 = prev[G1] ?? NEG;
    let g1From = G1;
    const atEnd = prev[nState(len)] ?? NEG;
    if (atEnd > g1) {
      g1 = atEnd;
      g1From = nState(len);
    }
    const topEnd = topVal[len];
    const topEndI = topIdx[len];
    if (topEnd !== undefined && topEndI !== undefined && topEnd > g1) {
      g1 = topEnd;
      g1From = eState(topEndI);
    }
    if (g1 > NEG) {
      cur[G1] = g1 + garbage;
      back[row + G1] = g1From;
    }

    const swap = prev;
    prev = cur;
    cur = swap;
  }

  // Best end: trailing garbage, the final blank, or a piece ending at the text end.
  const endingLast = endingAt[len];
  if (endingLast === undefined) return null;
  let state = G1;
  let stateVal = prev[G1] ?? NEG;
  const blankEnd = prev[nState(len)] ?? NEG;
  if (blankEnd > stateVal) {
    state = nState(len);
    stateVal = blankEnd;
  }
  for (const i of endingLast) {
    const v = prev[eState(i)] ?? NEG;
    if (v > stateVal) {
      state = eState(i);
      stateVal = v;
    }
  }
  if (stateVal === NEG) return null;

  const path = new Int32Array(T);
  for (let t = T - 1; t >= 0; t--) {
    path[t] = state;
    if (t === 0) break;
    // A missing back pointer is the existing "no path" marker (−1).
    state = back[t * NS + state] ?? -1;
    if (state < 0) return null;
  }

  const emissions: Emission[] = [];
  let first = -1;
  let last = -1;
  for (const [t, s] of path.entries()) {
    if (s <= len || s >= G0) continue;
    const i = s - len - 1;
    const open = emissions[emissions.length - 1];
    if (open && open.edge === i && open.endFrame === t - 1) open.endFrame = t;
    else {
      const edge = edges[i];
      if (edge === undefined) throw new RangeError(`forceAlign: path state ${s} is not an edge`);
      const [pos, pieceId, l] = edge;
      emissions.push({ edge: i, pieceId, pos, end: pos + l, startFrame: t, endFrame: t });
    }
    if (first < 0) first = t;
    last = t;
  }
  if (!emissions.length) return null;
  let total = 0;
  for (const [k, s] of path.subarray(first, last + 1).entries()) total += emitOf(s, first + k);
  return { emissions, score: total / emissions.length, timeSteps: T };
}
