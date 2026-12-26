// NTFS file IDs are 64-bit and routinely exceed Number.MAX_SAFE_INTEGER
// (2^53-1). Node reports them as deterministic doubles (same file -> same
// double), so on Windows an integral-but-unsafe stat value is still a stable
// identity; macOS/Linux inodes stay far below the safe range and keep the
// strict check.
export function validStatInteger(value: unknown): boolean {
  return Number.isSafeInteger(value)
    || (process.platform === 'win32' && Number.isInteger(value));
}
