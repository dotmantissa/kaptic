export function redirectSystemPath({ path }: { path: string; initial: boolean }) {
  try {
    if (new URL(path, 'kaptic://app').hostname === 'expo-sharing') return `/?share=${Date.now()}`
  } catch {
    return '/'
  }
  return path
}
