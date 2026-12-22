export function normalizeVector(vector: number[]): number[] {
  let squaredNorm = 0;
  for (const value of vector) {
    squaredNorm += value * value;
  }
  if (squaredNorm === 0) {
    return vector.slice();
  }
  const norm = Math.sqrt(squaredNorm);
  return vector.map((value) => value / norm);
}

export function cosineSimilarity(left: number[], right: number[]): number {
  if (left.length !== right.length) {
    throw new Error(
      `Vector dimensions do not match: ${left.length} vs ${right.length}`,
    );
  }
  let dot = 0;
  let leftSquared = 0;
  let rightSquared = 0;
  for (let index = 0; index < left.length; index += 1) {
    dot += left[index] * right[index];
    leftSquared += left[index] * left[index];
    rightSquared += right[index] * right[index];
  }
  if (leftSquared === 0 || rightSquared === 0) {
    return 0;
  }
  return dot / Math.sqrt(leftSquared * rightSquared);
}
