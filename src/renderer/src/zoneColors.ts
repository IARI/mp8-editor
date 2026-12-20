const COLORS = ['#e8a33d', '#4fb3a9', '#9a7fe0', '#e0637a']

export function zoneColor(zone: number): string {
  return COLORS[(zone - 1) % COLORS.length]
}
